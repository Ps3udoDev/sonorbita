mod common;
use sonorbita_lib::analysis::{index, left_le, volume};
use sonorbita_lib::wav::Clip;

fn clip(pcm: Vec<i16>) -> Clip {
    let frames = pcm.len() / 2;
    Clip {
        pcm: pcm.into(),
        frames,
        trimmed: false,
    }
}

#[test]
fn dimensiones_y_silencio() {
    for (frames, bloques) in [(48_000, 10), (48_001, 11), (76_801, 17)] {
        assert_eq!(volume(&clip(vec![0; frames * 2])).len(), bloques * 96 * 17);
    }
    assert!(volume(&clip(vec![0; 96_000])).iter().all(|&x| x == 0));
    assert_eq!(index(1, 2, 3), (96 + 2) * 17 + 3);
}

#[test]
fn canal_izquierdo() {
    let c = clip(vec![1, -2, 0x1234, 5]);
    assert_eq!(left_le(&c), vec![1, 0, 0x34, 0x12]);
}

#[test]
fn intervalo_parcial() {
    let c = clip(vec![0; 96_002]);
    assert_eq!(volume(&c), vec![0u8; 11 * 96 * 17]);
    let mut c = clip(vec![0; 153_602]);
    std::sync::Arc::make_mut(&mut c.pcm)[153_600] = 8_192;
    assert_eq!(left_le(&c).len(), 153_602);
    assert!(volume(&c)[16 * 96 * 17..].iter().any(|&x| x > 0));
}

#[test]
fn tonos_y_balance() {
    let v = volume(&clip(common::patron()));
    assert_eq!(v.len(), 489_600);
    for (t, b, x) in [(20, 43, 8), (120, 32, 0), (120, 52, 16), (170, 43, 8)] {
        assert!(v[index(t, b, x)] > 0);
        assert_eq!(
            v[index(t, b, x)],
            (0..17).map(|i| v[index(t, b, i)]).max().unwrap()
        );
    }
    assert!(v[index(251, 0, 0)..].iter().all(|&a| a == 0));
}

#[test]
fn barrido_y_rafagas() {
    let v = volume(&clip(common::patron()));
    for t in 50..100 {
        let lado = (0..17)
            .max_by_key(|&i| (v[index(t, 43, i)], std::cmp::Reverse(i)))
            .unwrap();
        let u = ((t - 50) as f64 + 0.5) / 50.0;
        assert!(
            (lado as f64 - 8.0 * (1.0 - (std::f64::consts::PI * u).cos())).abs() <= 1.0,
            "t={t} lado={lado}"
        );
    }
    // spec §5.A: se excluyen 100 ms a cada lado de los límites de tramo, así que t=200 queda fuera
    for t in 201..250 {
        let hay_energia = v[index(t, 0, 0)..index(t + 1, 0, 0)].iter().any(|&a| a > 0);
        assert_eq!(hay_energia, t % 5 == 2, "t={t}");
    }
}
