mod common;

#[test]
fn patron_de_treinta_segundos() {
    let p = common::patron();
    assert_eq!(p.len(), 2_880_000);
    assert!(p[..480_000].as_chunks::<2>().0.iter().all(|v| v[0] == v[1]));
    assert!(
        p[1_440_000..1_920_000]
            .as_chunks::<2>()
            .0
            .iter()
            .all(|v| v[0] == -v[1])
    );
    assert_eq!(
        p[1_920_000..2_400_000]
            .as_chunks::<48_000>()
            .0
            .iter()
            .filter(|b| b.iter().any(|&x| x != 0))
            .count(),
        10
    );
    assert!(p[2_400_000..].iter().all(|&x| x == 0));
}
