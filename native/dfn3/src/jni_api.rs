//! JNI bindings for com.voiceforge.app.Dfn3Native.
use jni::objects::{JByteArray, JClass, JFloatArray, JObject};
use jni::sys::{jfloat, jint, jlong};
use jni::JNIEnv;

use crate::Engine;

#[no_mangle]
pub extern "system" fn Java_com_voiceforge_app_Dfn3Native_nativeCreate(
    mut env: JNIEnv, _cls: JClass, model: JByteArray, atten_lim: jfloat, t0: jfloat, t1: jfloat, t2: jfloat,
) -> jlong {
    let bytes = match env.convert_byte_array(&model) { Ok(b) => b, Err(_) => return 0 };
    match Engine::new(&bytes, atten_lim, [t0, t1, t2]) {
        Ok(e) => Box::into_raw(Box::new(e)) as jlong,
        Err(err) => { let _ = env.throw_new("java/lang/IllegalStateException", format!("DFN3 init failed: {err}")); 0 }
    }
}

#[no_mangle]
pub extern "system" fn Java_com_voiceforge_app_Dfn3Native_nativeHop(_env: JNIEnv, _cls: JClass, ptr: jlong) -> jint {
    if ptr == 0 { return 0 }
    unsafe { (*(ptr as *mut Engine)).hop() as jint }
}

/// Processes `input` (a whole number of hops) in place into `output`.
#[no_mangle]
pub extern "system" fn Java_com_voiceforge_app_Dfn3Native_nativeProcess(
    mut env: JNIEnv, _cls: JClass, ptr: jlong, input: JFloatArray, output: JFloatArray,
) -> jint {
    if ptr == 0 { return -1 }
    let engine = unsafe { &mut *(ptr as *mut Engine) };
    let hop = engine.hop();
    let n = match env.get_array_length(&input) { Ok(n) => n as usize, Err(_) => return -1 };
    if n % hop != 0 { let _ = env.throw_new("java/lang/IllegalArgumentException", "input must be a multiple of the hop size"); return -1 }
    let mut inp = vec![0f32; n];
    if env.get_float_array_region(&input, 0, &mut inp).is_err() { return -1 }
    let mut out = vec![0f32; n];
    for (i, o) in inp.chunks(hop).zip(out.chunks_mut(hop)) {
        if let Err(err) = engine.process(i, o) { let _ = env.throw_new("java/lang/IllegalStateException", format!("DFN3 frame failed: {err}")); return -1 }
    }
    if env.set_float_array_region(&output, 0, &out).is_err() { return -1 }
    (n / hop) as jint
}

#[no_mangle]
pub extern "system" fn Java_com_voiceforge_app_Dfn3Native_nativeFree(_env: JNIEnv, _cls: JClass, ptr: jlong) {
    if ptr != 0 { unsafe { drop(Box::from_raw(ptr as *mut Engine)) } }
}

#[allow(dead_code)]
fn _unused(_: JObject) {}
