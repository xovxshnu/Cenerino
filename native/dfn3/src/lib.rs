//! DeepFilterNet3 with the same runtime settings as Cenerino's WASM build
//! (default RuntimeParams, attenuation limit, and the stage thresholds the app pins).
use anyhow::Result;
use df::tract::{DfParams, DfTract, RuntimeParams};
use ndarray::{ArrayView2, ArrayViewMut2};

pub struct Engine {
    m: DfTract,
}

impl Engine {
    pub fn new(model_targz: &[u8], atten_lim_db: f32, thresholds: [f32; 3]) -> Result<Self> {
        let r = RuntimeParams::default_with_ch(1).with_atten_lim(atten_lim_db);
        let p = DfParams::from_bytes(model_targz)?;
        let mut m = DfTract::new(p, &r)?;
        m.min_db_thresh = thresholds[0];
        m.max_db_erb_thresh = thresholds[1];
        m.max_db_df_thresh = thresholds[2];
        Ok(Self { m })
    }

    pub fn hop(&self) -> usize {
        self.m.hop_size
    }

    /// Process one hop of samples (48 kHz mono). Returns the local SNR estimate.
    pub fn process(&mut self, input: &[f32], output: &mut [f32]) -> Result<f32> {
        let hop = self.m.hop_size;
        let i = ArrayView2::from_shape((1, hop), &input[..hop])?;
        let o = ArrayViewMut2::from_shape((1, hop), &mut output[..hop])?;
        self.m.process(i, o)
    }
}

mod jni_api;
