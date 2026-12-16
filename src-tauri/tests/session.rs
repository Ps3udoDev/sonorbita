use sonorbita_lib::session::Session;
use sonorbita_lib::wav::Clip;

fn clip() -> Clip {
    Clip {
        pcm: vec![0; 96_000].into(),
        frames: 48_000,
        trimmed: false,
    }
}

#[test]
fn apertura_transaccional() {
    let mut s = Session::default();
    s.begin_open().unwrap();
    let a = s.install("uno.wav".into(), clip(), vec![0; 10 * 96 * 17], false);
    s.begin_open().unwrap();
    assert!(s.begin_open().is_err());
    s.cancel_open();
    assert_eq!(s.info().unwrap().id, a.id);
    assert!(!s.info().unwrap().available);
}

#[test]
fn id_inexistente_no_entrega_datos() {
    let mut s = Session::default();
    assert_eq!(s.volume(1).unwrap_err().code, "unknown_id");
    s.begin_open().unwrap();
    let a = s.install("uno.wav".into(), clip(), vec![7; 4], false);
    assert_eq!(s.volume(a.id).unwrap(), vec![7; 4]);
    assert_eq!(s.left(a.id).unwrap().len(), 96_000);
    assert_eq!(s.volume(a.id + 1).unwrap_err().code, "unknown_id");
    assert_eq!(s.left(a.id + 1).unwrap_err().code, "unknown_id");
    assert_eq!(s.play(a.id + 1).unwrap_err().code, "unknown_id");
    assert_eq!(s.status(a.id + 1, 0).unwrap_err().code, "unknown_id");
}

#[test]
fn detener_es_idempotente() {
    let mut s = Session::default();
    s.begin_open().unwrap();
    let a = s.install("uno.wav".into(), clip(), vec![], false);
    let x = s.stop(a.id, 0).unwrap();
    assert_eq!(x, s.stop(a.id, 0).unwrap());
    assert_eq!(x.frame, 0);
}

#[test]
fn stop_de_ejecucion_vieja_no_actua() {
    let mut s = Session::default();
    s.begin_open().unwrap();
    let a = s.install("uno.wav".into(), clip(), vec![], false);
    let before = s.status(a.id, 0).unwrap();
    assert_eq!(s.stop(a.id, 99).unwrap(), before);
    assert_eq!(s.status(a.id, 99).unwrap(), before);
}

#[test]
fn fallo_al_iniciar_deja_error_y_conserva_la_escena() {
    use sonorbita_lib::player::AudioError;
    let mut s = Session::default();
    s.begin_open().unwrap();
    let a = s.install("uno.wav".into(), clip(), vec![5], true);
    let e = s
        .play_with(a.id, |_| Err(AudioError::NoOutput))
        .unwrap_err();
    assert_eq!(e.code, "no_output");
    let st = s.status(a.id, 0).unwrap();
    assert_eq!(st.phase, sonorbita_lib::session::Phase::Error);
    assert!(st.message.is_some());
    assert!(!s.info().unwrap().available);
    assert_eq!(s.volume(a.id).unwrap(), vec![5]);
}

#[test]
fn reproducir_durante_la_preparacion_es_busy() {
    let mut s = Session::default();
    s.begin_open().unwrap();
    let a = s.install("uno.wav".into(), clip(), vec![], true);
    s.begin_open().unwrap();
    assert_eq!(s.play(a.id).unwrap_err().code, "busy");
}
