//! Agglomerative clustering of speaker embeddings.

/// A speaker needs at least this many window embeddings; smaller clusters are stray windows.
const MIN_CLUSTER_SIZE: usize = 3;

/// Groups embeddings by speaker: agglomerative, cosine distance, average linkage, merging
/// while the closest two clusters are nearer than `threshold`. A cluster under
/// `MIN_CLUSTER_SIZE` members joins the large cluster with the smallest average distance
/// to it (nothing moves when no cluster is large). Labels are 1..n in order of each
/// cluster's first member.
pub fn cluster(embeddings: &[Vec<f32>], threshold: f32) -> Vec<u32> {
    let n = embeddings.len();
    let unit: Vec<Vec<f32>> = embeddings
        .iter()
        .map(|e| {
            let norm = e.iter().map(|v| v * v).sum::<f32>().sqrt().max(f32::EPSILON);
            e.iter().map(|v| v / norm).collect()
        })
        .collect();
    let mut dist = vec![vec![0f32; n]; n];
    for i in 0..n {
        for j in i + 1..n {
            let d = 1.0 - unit[i].iter().zip(&unit[j]).map(|(a, b)| a * b).sum::<f32>();
            dist[i][j] = d;
            dist[j][i] = d;
        }
    }
    // Linkage overwrites `dist`; the stray-window pass needs the original pairs.
    let pairs = dist.clone();
    let mut size = vec![1f32; n];
    let mut alive = vec![true; n];
    // Cluster of each embedding, named by one of its members.
    let mut of: Vec<usize> = (0..n).collect();
    // shortcut: O(n³) closest-pair scan; an hour of meeting is n ≈ 700–2 150 embeddings,
    // seconds in release. Switch to nearest-neighbour chains if long meetings get slow.
    loop {
        let mut best: Option<(usize, usize, f32)> = None;
        for i in (0..n).filter(|&i| alive[i]) {
            for j in (i + 1..n).filter(|&j| alive[j]) {
                if best.map_or(true, |(.., d)| dist[i][j] < d) {
                    best = Some((i, j, dist[i][j]));
                }
            }
        }
        let Some((i, j, _)) = best.filter(|&(.., d)| d < threshold) else { break };
        // Average linkage (Lance–Williams): the new distance is the size-weighted mean.
        for k in (0..n).filter(|&k| alive[k] && k != i && k != j) {
            let merged = (size[i] * dist[i][k] + size[j] * dist[j][k]) / (size[i] + size[j]);
            dist[i][k] = merged;
            dist[k][i] = merged;
        }
        size[i] += size[j];
        alive[j] = false;
        for c in of.iter_mut().filter(|c| **c == j) {
            *c = i;
        }
    }
    let mut members: Vec<Vec<usize>> = vec![Vec::new(); n];
    for (i, &c) in of.iter().enumerate() {
        members[c].push(i);
    }
    let large: Vec<usize> = (0..n).filter(|&c| members[c].len() >= MIN_CLUSTER_SIZE).collect();
    let average = |from: &[usize], to: &[usize]| {
        let pairs = &pairs;
        from.iter().flat_map(|&a| to.iter().map(move |&b| pairs[a][b])).sum::<f32>()
            / (from.len() * to.len()) as f32
    };
    for small in (0..n).filter(|&c| (1..MIN_CLUSTER_SIZE).contains(&members[c].len())) {
        let nearest = large
            .iter()
            .copied()
            .min_by(|&a, &b| average(&members[small], &members[a]).total_cmp(&average(&members[small], &members[b])));
        if let Some(target) = nearest {
            for &i in &members[small] {
                of[i] = target;
            }
        }
    }
    let mut labels: Vec<usize> = Vec::new();
    of.iter()
        .map(|c| match labels.iter().position(|l| l == c) {
            Some(p) => p as u32 + 1,
            None => {
                labels.push(*c);
                labels.len() as u32
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn around(direction: usize, noise: f32) -> Vec<f32> {
        let mut v = vec![noise; 8];
        v[direction] = 1.0;
        v
    }

    #[test]
    fn cluster_separates_two_groups() {
        let embeddings = vec![
            around(3, 0.05),
            around(3, 0.1),
            around(5, 0.05),
            around(3, 0.02),
            around(5, 0.1),
            around(5, 0.02),
        ];
        assert_eq!(cluster(&embeddings, 0.6), vec![1, 1, 2, 1, 2, 2]);
    }

    #[test]
    fn cluster_single_speaker() {
        let embeddings: Vec<_> = [0.0, 0.05, 0.1, 0.15].iter().map(|&n| around(0, n)).collect();
        assert_eq!(cluster(&embeddings, 0.6), vec![1, 1, 1, 1]);
        assert!(cluster(&[], 0.6).is_empty());
    }

    const A: [f32; 3] = [1.0, 0.0, 0.0];
    const B: [f32; 3] = [0.0, 1.0, 0.0];

    /// `base` nudged a little on every axis, so the group's members differ.
    fn near(base: [f32; 3], nudge: f32) -> Vec<f32> {
        vec![base[0] + nudge, base[1] + nudge, base[2] + nudge]
    }

    fn group(base: [f32; 3]) -> Vec<Vec<f32>> {
        [0.0, 0.003, 0.006].iter().map(|&n| near(base, n)).collect()
    }

    #[test]
    fn a_stray_window_joins_the_nearer_speaker() {
        // Too far from both groups to merge at 0.01, but nearer to B.
        let lone = vec![0.3, 1.0, 0.0];
        let embeddings = [vec![lone], group(A), group(B)].concat();
        // B holds the first member, so it is labelled 1 and the labels stay contiguous.
        assert_eq!(cluster(&embeddings, 0.01), vec![1, 2, 2, 2, 1, 1, 1]);
    }

    #[test]
    fn two_large_groups_stay_apart() {
        let embeddings = [group(A), group(B)].concat();
        assert_eq!(cluster(&embeddings, 0.01), vec![1, 1, 1, 2, 2, 2]);
    }

    #[test]
    fn without_a_large_cluster_nothing_is_reassigned() {
        assert_eq!(cluster(&[A.to_vec(), B.to_vec()], 0.6), vec![1, 2]);
    }
}
