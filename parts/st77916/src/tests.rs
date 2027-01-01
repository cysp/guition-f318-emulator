use super::*;

fn send(p: &mut Panel, lines: u32, bytes: &[u8], keep: bool) {
    p.on_bus(&BusRequest {
        op: Some(bus_request::Op::Spi(SpiTransfer {
            tx_lines: lines,
            line_pins: vec![14, 15, 16, 17],
            tx: bytes.to_vec(),
            cs_keep_active: keep,
            ..Default::default()
        })),
        ..Default::default()
    });
}

fn cmd(p: &mut Panel, c: u8, args: &[u8]) {
    send(p, 1, &[&[2, 0, c, 0][..], args].concat(), false)
}

fn panel() -> Panel {
    let mut p = Panel::default();
    p.configure(&PartConfig {
        pins: [
            ("D0", 14),
            ("D1", 15),
            ("D2", 16),
            ("D3", 17),
            ("CS", 13),
            ("SCK", 12),
            ("TE", 19),
            ("RST", 18),
            ("BL", 7),
        ]
        .into_iter()
        .map(|(key, n)| (key.into(), n))
        .collect(),
        ..Default::default()
    });

    p.on_pins((1 << 18) | 128, 0);
    cmd(&mut p, 0x11, &[]);
    cmd(&mut p, 0x21, &[]);
    cmd(&mut p, 0x29, &[]);
    cmd(&mut p, 0x3a, &[85]);
    p.render();
    p
}

#[test]
fn odd_factory_chunks_and_dirty_rows() {
    let mut p = panel();
    cmd(&mut p, 0x2b, &[0, 0, 1, 103]);
    let data: Vec<_> = (0..360 * 360)
        .flat_map(|n| (n as u16).to_be_bytes())
        .collect();

    send(&mut p, 1, &[50, 0, 44, 0], true);
    for chunk in data.chunks(32767) {
        send(&mut p, 4, chunk, chunk.len() == 32767)
    }

    for (i, v) in p.gram[..360 * 360].iter().enumerate() {
        assert_eq!(*v, i as u16)
    }
    assert_eq!(p.render().unwrap().len(), 518408);
    assert!(p.render().is_none());

    cmd(&mut p, 42, &[0, 179, 0, 180]);
    cmd(&mut p, 43, &[0, 180, 0, 180]);
    send(&mut p, 1, &[0x32, 0, 44, 0], true);
    send(&mut p, 4, &[248, 0, 7, 224], false);

    let row = p.render().unwrap();
    assert_eq!(row[..8], [180, 0, 1, 0, 104, 1, 104, 1]);
    assert_eq!(row[724..732], [255, 0, 0, 255, 0, 255, 0, 255]);
    assert_eq!(p.unsupported, 0);
}

#[test]
fn reported_quad_pad_mismatch_is_observable_without_discarding_pixels() {
    let mut p = panel();
    for (expected, pins) in [(0, vec![14, 15, 16, 17]), (1, vec![14, 15, 17, 16])] {
        for (lines, line_pins, tx, keep) in [
            (1, vec![14, 15], vec![0x32, 0, 44, 0], true),
            (4, pins, vec![248, 0], false),
        ] {
            p.on_bus(&BusRequest {
                op: Some(bus_request::Op::Spi(SpiTransfer {
                    tx_lines: lines,
                    line_pins,
                    tx,
                    cs_keep_active: keep,
                    ..Default::default()
                })),
                ..Default::default()
            });
        }
        assert_eq!(p.pad_mismatches, expected);
        assert_eq!(p.render().unwrap()[8..12], [255, 0, 0, 255]);
    }
}

#[test]
fn reject_broken_transfers_and_bound_storage() {
    let mut p = panel();
    send(&mut p, 1, &[50, 0, 44, 0], true);
    send(&mut p, 1, &[1, 2], false);
    cmd(&mut p, 44, &[248]);
    cmd(&mut p, 44, &[0]);
    cmd(&mut p, 42, &[0, 0, 1, 104]);
    cmd(&mut p, 0x51, &[0; 500]);
    assert_eq!(p.unsupported, 5);
    assert!(p.render().is_none());
    cmd(&mut p, 0xf0, &[1]);
    cmd(&mut p, 0x28, &[]);
    assert!(p.lit());
    cmd(&mut p, 0xf0, &[0]);
    cmd(&mut p, 0x36, &[32]);
    cmd(&mut p, 42, &[1, 133, 1, 133]);
    cmd(&mut p, 44, &[1, 2]);
    assert_eq!(p.gram[389 * 360], 258);
}

#[test]
fn blanking_reset_and_te() {
    let mut p = panel();
    cmd(&mut p, 44, &[248, 0]);
    cmd(&mut p, 53, &[0]);
    assert!(p.poll(1).is_some());
    assert!(p.poll(2).is_none());
    assert!(p.poll(FRAME_NS + 1).is_some());
    cmd(&mut p, 52, &[]);
    assert!(p.poll(3 * FRAME_NS).is_none());

    cmd(&mut p, 40, &[]);
    assert_eq!(p.render().unwrap()[8], 0);
    cmd(&mut p, 41, &[]);
    assert_eq!(p.render().unwrap()[8], 255);

    p.on_pins(128, 0);
    assert!(!p.lit());
    assert_eq!(p.gram[0], 0xf800);
}

#[test]
fn sdk_full_frame_and_pwm_dispatch() {
    let mut part = esp_part::Part::<Panel, PART_BUFFER>::default();
    part.device = panel();

    let n = part.write(&EmulatorMessage {
        sim_time_ns: 0,
        payload: Some(esp_part::Payload::PwmState(PwmState {
            pin: 7,
            period_ns: 40000,
            high_ns: 0,
        })),
    });
    part.on_message(n);

    assert!(!part.device.lit());
    assert_eq!(part.render(), 518408);
    assert_eq!(part.render(), 0);
}

#[test]
fn three_wire_display_off_requires_a_write_only_transfer() {
    let mut p = panel();
    for rx_len in [1, 0] {
        p.on_bus(&BusRequest {
            op: Some(bus_request::Op::Spi(SpiTransfer {
                three_wire: true,
                tx_lines: 1,
                tx: vec![2, 0, 0x28, 0],
                rx_len,
                ..Default::default()
            })),
            ..Default::default()
        });
        assert_eq!(p.lit(), rx_len != 0);
        assert_eq!(p.unsupported, 1);
    }
}

#[test]
fn full_duplex_mosi_still_writes_with_undriven_miso() {
    let mut p = panel();
    assert!(p.lit());

    let r = p
        .on_bus(&BusRequest {
            correlation_id: 91,
            op: Some(bus_request::Op::Spi(SpiTransfer {
                tx_lines: 1,
                rx_lines: 1,
                rx_len: 4,
                tx: vec![2, 0, 0x28, 0],
                ..Default::default()
            })),
        })
        .unwrap();

    assert!(!p.lit());
    assert_eq!(r.correlation_id, 91);
    assert!(!r.ack);
    assert!(r.data.is_empty());
}

#[test]
fn split_headers_and_rejected_writes_end_at_chip_select() {
    let mut p = panel();
    send(&mut p, 1, &[0x32, 0], true);
    send(&mut p, 1, &[0x2c, 0], true);
    send(&mut p, 4, &[0xf8], true);
    send(&mut p, 4, &[0x00], false);
    assert_eq!(p.gram[0], 0xf800);

    send(&mut p, 1, &[2, 0], false);
    send(&mut p, 1, &[0x32, 0, 44, 0], true);
    send(&mut p, 1, &[0xff], true);
    send(&mut p, 4, &[0, 0], false);
    assert_eq!(p.unsupported, 2);
    assert_eq!(p.gram[0], 0xf800);
    cmd(&mut p, 44, &[0, 31]);
    assert_eq!(p.gram[0], 31);
}
