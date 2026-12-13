//! Speed and parity probe: dfn3_bench <model> <seconds> [in.f32 out.f32]
use std::time::Instant;
fn main() -> anyhow::Result<()> {
    let a: Vec<String> = std::env::args().collect();
    let model = std::fs::read(&a[1])?;
    let mut e = cenerino_dfn::Engine::new(&model, 100.0, [-10.0, 100.0, 100.0])?;
    let hop = e.hop();
    let input: Vec<f32> = if a.len() > 3 {
        std::fs::read(&a[3])?.chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect()
    } else {
        let n = (a[2].parse::<f32>()? * 48000.0) as usize;
        let mut s: u64 = 7;
        (0..n).map(|i| { s = s.wrapping_mul(6364136223846793005).wrapping_add(1); let t = i as f32 / 48000.0;
            0.1 * (2.0 * std::f32::consts::PI * 150.0 * t).sin() * if (t * 3.0).sin() > 0.0 { 1.0 } else { 0.0 } + 0.03 * ((s >> 33) as f32 / 2147483648.0 - 1.0) }).collect()
    };
    let frames = input.len() / hop;
    let mut out = vec![0f32; frames * hop];
    let t = Instant::now();
    for f in 0..frames { e.process(&input[f * hop..(f + 1) * hop], &mut out[f * hop..(f + 1) * hop])?; }
    let ms = t.elapsed().as_secs_f64() * 1000.0;
    let secs = input.len() as f64 / 48000.0;
    println!("audio {secs:.1} s, {frames} frames, {ms:.0} ms, RTF {:.3}", ms / 1000.0 / secs);
    if a.len() > 4 { std::fs::write(&a[4], out.iter().flat_map(|v| v.to_le_bytes()).collect::<Vec<u8>>())?; }
    Ok(())
}
