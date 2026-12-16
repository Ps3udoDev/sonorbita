use sonorbita_lib::clock::Clock;

#[test]
fn prediccion_invalida_y_fin() {
    let mut c = Clock::new(960);
    c.anchor(0, 480, 0, Some(10_000));
    assert_eq!(c.position(9_000), 0);
    assert_eq!(c.position(15_000), 240);
    c.anchor(480, 480, 10_000, Some(9_000));
    assert!(c.estimated());
    assert_eq!(c.position(16_000), 288);
    assert_eq!(c.position(25_000), 720);
    assert_eq!(c.position(30_000), 960);
    assert_eq!(c.position(40_000), 960);
}
#[test]
fn sin_marca_inicial() {
    let mut c = Clock::new(480);
    c.anchor(0, 480, 0, None);
    assert!(c.estimated());
    assert_eq!(c.position(15_000), 240);
}
