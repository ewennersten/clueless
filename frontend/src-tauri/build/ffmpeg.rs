// ============================================================================
// FFmpeg sidecar, prepared at build time
// ============================================================================
//
// Clueless only uses ffmpeg to encode recordings (f32le pipe -> AAC in MP4), to
// join recording chunks (concat, stream copy) and to decode imported audio that
// Symphonia can't (mkv/webm/wma, ...). Where the binary comes from:
//
// - macOS: compiled from the official, PGP-signed source release on ffmpeg.org,
//   pinned by version and SHA-256, configured with only the formats above and no
//   GPL components (LGPL-2.1). Takes about 30 s once; the result is cached in
//   binaries/ next to a stamp describing the recipe.
// - Windows / Linux: the LGPL builds by BtbN that ffmpeg.org links to, pinned by
//   release and SHA-256. BtbN prunes old dated releases, so this pin may need a
//   refresh (see docs/NETWORK.md).
//
// The signature of SOURCE_URL was verified against the FFmpeg release signing
// key (FCF9 86EA 15E6 E293 A564 4F10 B432 2F04 D676 58D8) before pinning its hash.

use std::path::{Path, PathBuf};

const SOURCE_VERSION: &str = "9.0.2";
const SOURCE_URL: &str = "https://ffmpeg.org/releases/ffmpeg-9.0.2.tar.xz";
const SOURCE_SHA256: &str = "8c3850283eb25fa026482078a04051e0be17347b09ef81a0849bec15a96e002e";

/// Only what Clueless needs; everything else (including networking) is off.
const CONFIGURE_FLAGS: &[&str] = &[
    "--disable-everything",
    "--disable-autodetect",
    "--disable-network",
    "--disable-doc",
    "--disable-debug",
    "--disable-shared",
    "--enable-static",
    "--disable-programs",
    "--enable-ffmpeg",
    "--disable-avdevice",
    "--disable-swscale",
    "--enable-swresample",
    "--enable-protocol=file,pipe",
    "--enable-demuxer=aac,asf,concat,flac,matroska,mov,mp3,ogg,wav,pcm_f32le,pcm_s16le",
    "--enable-muxer=mp4,mov,ipod,wav",
    "--enable-decoder=aac,aac_latm,alac,flac,mp3,mp3float,opus,vorbis,wmav1,wmav2,wmapro,pcm_s16le,pcm_s24le,pcm_s32le,pcm_f32le,pcm_f64le,pcm_u8,pcm_s16be,pcm_s24be",
    "--enable-encoder=aac,pcm_s16le",
    "--enable-parser=aac,aac_latm,flac,mpegaudio,opus,vorbis",
    "--enable-bsf=aac_adtstoasc",
    "--enable-filter=abuffer,abuffersink,aformat,anull,aresample",
];

struct Prebuilt {
    url: String,
    sha256: &'static str,
}

const BTBN_RELEASE: &str = "https://github.com/BtbN/FFmpeg-Builds/releases/download/autobuild-2026-10-16-13-04";

fn prebuilt_for(target: &str) -> Option<Prebuilt> {
    let (file, sha256) = if target.contains("windows") {
        ("ffmpeg-n9.0.2-28-g669f5ab083-win64-lgpl-9.0.zip", "fe7aab7fb1e83b4be657ae46d949a01812cabc60d35766d51fad8dcf97c69319")
    } else if target.contains("linux") && target.contains("aarch64") {
        ("ffmpeg-n9.0.2-28-g669f5ab083-linuxarm64-lgpl-9.0.tar.xz", "87d6a6fc1100cd1cea5b7ee549e62187c49adc59c4063edbffcd1fd8424ed692")
    } else if target.contains("linux") {
        ("ffmpeg-n9.0.2-28-g669f5ab083-linux64-lgpl-9.0.tar.xz", "5e90ecce92a64495345f7d92c3238ca579483e54c20671c0a9e1eac6096a6882")
    } else {
        return None;
    };
    Some(Prebuilt {
        url: format!("{BTBN_RELEASE}/{file}"),
        sha256,
    })
}

/// Identifies how the cached binary was produced; a mismatch forces a rebuild.
fn recipe(target: &str) -> String {
    match prebuilt_for(target) {
        Some(p) => format!("prebuilt {} {}", p.url, p.sha256),
        None => format!("source {} {} {}", SOURCE_VERSION, SOURCE_SHA256, CONFIGURE_FLAGS.join(" ")),
    }
}

/// Make sure binaries/ffmpeg-<target> exists and matches the current recipe.
pub fn ensure_ffmpeg_binary() {
    let target = std::env::var("TARGET")
        .or_else(|_| std::env::var("HOST"))
        .expect("Neither TARGET nor HOST environment variable set");
    let binary_name = if target.contains("windows") {
        format!("ffmpeg-{}.exe", target)
    } else {
        format!("ffmpeg-{}", target)
    };
    let manifest_dir = std::env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR not set");
    let binaries_dir = PathBuf::from(&manifest_dir).join("binaries");
    let binary_path = binaries_dir.join(&binary_name);
    let stamp_path = binaries_dir.join(format!("{binary_name}.recipe"));
    let wanted = recipe(&target);

    let cached_recipe = std::fs::read_to_string(&stamp_path).unwrap_or_default();
    if binary_path.exists() && cached_recipe == wanted && verify_ffmpeg_binary(&binary_path) {
        return;
    }
    if binary_path.exists() {
        println!("cargo:warning=FFmpeg: cached binary is from another recipe, replacing it");
        let _ = std::fs::remove_file(&binary_path);
    }
    std::fs::create_dir_all(&binaries_dir).expect("Failed to create binaries directory");

    let result = match prebuilt_for(&target) {
        Some(prebuilt) => install_prebuilt(&prebuilt, &target, &binary_path),
        None => build_from_source(&target, &binary_path),
    };
    if let Err(e) = result {
        panic!("FFmpeg: {e}");
    }
    if !verify_ffmpeg_binary(&binary_path) {
        panic!("FFmpeg: the produced binary does not run");
    }
    std::fs::write(&stamp_path, wanted).expect("Failed to write FFmpeg recipe stamp");
}

/// Download `url` to a temp file and check its SHA-256.
fn download_verified(url: &str, sha256: &str, name: &str) -> Result<PathBuf, String> {
    use sha2::{Digest, Sha256};

    println!("cargo:warning=FFmpeg: downloading {url}");
    let client = reqwest::blocking::Client::builder()
        .timeout(std::time::Duration::from_secs(600))
        .build()
        .map_err(|e| format!("HTTP client: {e}"))?;
    let response = client.get(url).send().map_err(|e| format!("download {url}: {e}"))?;
    if !response.status().is_success() {
        return Err(format!("download {url}: HTTP {}", response.status()));
    }
    let bytes = response.bytes().map_err(|e| format!("download {url}: {e}"))?;
    let actual = format!("{:x}", Sha256::digest(&bytes));
    if actual != sha256 {
        return Err(format!("checksum mismatch for {url}: expected {sha256}, got {actual}"));
    }
    let path = std::env::temp_dir().join(format!("clueless-ffmpeg-{}-{name}", std::process::id()));
    std::fs::write(&path, &bytes).map_err(|e| format!("write {path:?}: {e}"))?;
    Ok(path)
}

fn install_prebuilt(prebuilt: &Prebuilt, target: &str, output_path: &Path) -> Result<(), String> {
    let file_name = prebuilt.url.rsplit('/').next().unwrap_or("ffmpeg-archive");
    let archive = download_verified(&prebuilt.url, prebuilt.sha256, file_name)?;
    let extract_dir = std::env::temp_dir().join(format!("clueless-ffmpeg-extract-{target}"));
    let _ = std::fs::remove_dir_all(&extract_dir);
    std::fs::create_dir_all(&extract_dir).map_err(|e| format!("create {extract_dir:?}: {e}"))?;
    if file_name.ends_with(".zip") {
        extract_zip(&archive, &extract_dir)?;
    } else {
        extract_tar_xz(&archive, &extract_dir)?;
    }
    let found = find_ffmpeg_in_extracted_dir(&extract_dir, target)?;
    std::fs::copy(&found, output_path).map_err(|e| format!("copy ffmpeg: {e}"))?;
    make_executable(output_path)?;
    let _ = std::fs::remove_file(&archive);
    let _ = std::fs::remove_dir_all(&extract_dir);
    Ok(())
}

/// Compile ffmpeg from the pinned official source release.
fn build_from_source(target: &str, output_path: &Path) -> Result<(), String> {
    println!("cargo:warning=FFmpeg: building {SOURCE_VERSION} from the official source (once, ~30 s)");
    let tarball = download_verified(SOURCE_URL, SOURCE_SHA256, &format!("ffmpeg-{SOURCE_VERSION}.tar.xz"))?;
    let out_dir = PathBuf::from(std::env::var("OUT_DIR").map_err(|e| format!("OUT_DIR: {e}"))?);
    let work = out_dir.join("ffmpeg-build");
    let _ = std::fs::remove_dir_all(&work);
    std::fs::create_dir_all(&work).map_err(|e| format!("create {work:?}: {e}"))?;
    extract_tar_xz(&tarball, &work)?;
    let _ = std::fs::remove_file(&tarball);
    let source_dir = work.join(format!("ffmpeg-{SOURCE_VERSION}"));
    let build_dir = work.join("build");
    std::fs::create_dir_all(&build_dir).map_err(|e| format!("create {build_dir:?}: {e}"))?;

    let mut args: Vec<String> = CONFIGURE_FLAGS.iter().map(|s| s.to_string()).collect();
    let target_arch = target.split('-').next().unwrap_or("");
    let host = std::env::var("HOST").unwrap_or_default();
    let host_arch = host.split('-').next().unwrap_or("");
    if target_arch == "x86_64" {
        // Audio needs no hand-written x86 assembly; this avoids requiring nasm.
        args.push("--disable-x86asm".into());
    }
    if target_arch != host_arch {
        let arch = if target_arch == "aarch64" { "arm64" } else { target_arch };
        args.push("--enable-cross-compile".into());
        args.push(format!("--arch={target_arch}"));
        args.push("--target-os=darwin".into());
        args.push(format!("--cc=clang -arch {arch}"));
    }

    run(std::process::Command::new(source_dir.join("configure")).args(&args).current_dir(&build_dir), "configure")?;
    let jobs = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4);
    run(
        std::process::Command::new("make").arg(format!("-j{jobs}")).arg("ffmpeg").current_dir(&build_dir),
        "make",
    )?;
    std::fs::copy(build_dir.join("ffmpeg"), output_path).map_err(|e| format!("copy ffmpeg: {e}"))?;
    make_executable(output_path)?;
    let _ = std::fs::remove_dir_all(&work);
    Ok(())
}

fn run(command: &mut std::process::Command, what: &str) -> Result<(), String> {
    let output = command.output().map_err(|e| format!("{what}: {e}"))?;
    if output.status.success() {
        Ok(())
    } else {
        let tail = |b: &[u8]| {
            let s = String::from_utf8_lossy(b);
            s.lines().rev().take(30).collect::<Vec<_>>().into_iter().rev().collect::<Vec<_>>().join("\n")
        };
        Err(format!("{what} failed:\n{}\n{}", tail(&output.stdout), tail(&output.stderr)))
    }
}

fn make_executable(path: &Path) -> Result<(), String> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755))
            .map_err(|e| format!("chmod {path:?}: {e}"))?;
    }
    let _ = path;
    Ok(())
}

/// Extract ZIP archive (Windows, macOS)
fn extract_zip(
    archive_path: &std::path::Path,
    extract_dir: &std::path::Path,
) -> Result<(), String> {
    use std::io::Read;

    let file = std::fs::File::open(archive_path)
        .map_err(|e| format!("Failed to open ZIP: {}", e))?;

    let mut archive = zip::ZipArchive::new(file)
        .map_err(|e| format!("Failed to read ZIP archive: {}", e))?;

    for i in 0..archive.len() {
        let mut file = archive.by_index(i)
            .map_err(|e| format!("Failed to read ZIP entry {}: {}", i, e))?;

        // Use enclosed_name() to prevent Zip Slip path traversal attacks
        let outpath = match file.enclosed_name() {
            Some(name) => extract_dir.join(name),
            None => {
                // Skip entries with path traversal sequences (e.g., "../")
                println!("cargo:warning=⚠️  Skipping suspicious ZIP entry: {}", file.name());
                continue;
            }
        };

        if file.is_dir() {
            // Directory
            std::fs::create_dir_all(&outpath)
                .map_err(|e| format!("Failed to create directory: {}", e))?;
        } else {
            // File
            if let Some(parent) = outpath.parent() {
                std::fs::create_dir_all(parent)
                    .map_err(|e| format!("Failed to create parent directory: {}", e))?;
            }

            let mut outfile = std::fs::File::create(&outpath)
                .map_err(|e| format!("Failed to create output file: {}", e))?;

            std::io::copy(&mut file, &mut outfile)
                .map_err(|e| format!("Failed to extract file: {}", e))?;
        }

        // Set Unix permissions if available
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            if let Some(mode) = file.unix_mode() {
                std::fs::set_permissions(&outpath, std::fs::Permissions::from_mode(mode))
                    .ok();
            }
        }
    }

    Ok(())
}

/// Extract TAR.XZ archive (Linux)
fn extract_tar_xz(
    archive_path: &std::path::Path,
    extract_dir: &std::path::Path,
) -> Result<(), String> {
    let file = std::fs::File::open(archive_path)
        .map_err(|e| format!("Failed to open TAR.XZ: {}", e))?;

    // Decompress XZ
    let decompressor = xz2::read::XzDecoder::new(file);

    // Extract TAR
    let mut archive = tar::Archive::new(decompressor);
    archive.unpack(extract_dir)
        .map_err(|e| format!("Failed to extract TAR: {}", e))?;

    Ok(())
}

/// Find FFmpeg binary in extracted directory (handles nested structures)
fn find_ffmpeg_in_extracted_dir(
    extract_dir: &std::path::Path,
    target: &str,
) -> Result<std::path::PathBuf, String> {
    let executable_name = if target.contains("windows") {
        "ffmpeg.exe"
    } else {
        "ffmpeg"
    };

    // Search patterns (in priority order)
    let search_patterns = [
        extract_dir.join(executable_name),                    // Flat: ffmpeg
        extract_dir.join("bin").join(executable_name),        // Nested: bin/ffmpeg
    ];

    // Try direct paths first
    for pattern in &search_patterns {
        if pattern.exists() && pattern.is_file() {
            return Ok(pattern.clone());
        }
    }

    // Recursive search for nested directories (e.g., ffmpeg-6.0-full_build/bin/ffmpeg.exe)
    for entry in std::fs::read_dir(extract_dir)
        .map_err(|e| format!("Failed to read extract dir: {}", e))?
    {
        let entry = entry.map_err(|e| format!("Failed to read entry: {}", e))?;
        let path = entry.path();

        if path.is_dir() {
            // Check bin/ subdirectory
            let bin_path = path.join("bin").join(executable_name);
            if bin_path.exists() && bin_path.is_file() {
                return Ok(bin_path);
            }

            // Check root of subdirectory
            let root_path = path.join(executable_name);
            if root_path.exists() && root_path.is_file() {
                return Ok(root_path);
            }
        }
    }

    Err(format!("FFmpeg binary '{}' not found in extracted archive", executable_name))
}

/// Verify FFmpeg binary is functional (runs -version successfully)
fn verify_ffmpeg_binary(path: &std::path::Path) -> bool {
    match std::process::Command::new(path)
        .arg("-version")
        .output()
    {
        Ok(output) => {
            if output.status.success() {
                let stdout = String::from_utf8_lossy(&output.stdout);
                stdout.lines().next().is_some_and(|line| line.starts_with("ffmpeg version"))
            } else {
                false
            }
        }
        Err(_) => false,
    }
}
