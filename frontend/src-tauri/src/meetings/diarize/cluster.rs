//! Agglomerative clustering of speaker embeddings.

/// Groups embeddings by speaker: agglomerative, cosine distance, average linkage, merging
/// while the closest two clusters are nearer than `threshold`. Labels are 1..n in order of
/// each cluster's first member.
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
}
