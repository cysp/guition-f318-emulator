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

    for (i, &[r, g, b]) in p.gram[..360 * 360].iter().enumerate() {
        let word = u16::from(r >> 3) << 11 | u16::from(g >> 2) << 5 | u16::from(b >> 3);
        assert_eq!(word, i as u16)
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
    assert_eq!(p.gram[389 * 360], [0, 32, 16]);
}

#[test]
fn writes_cross_the_preview_edge_without_wrapping() {
    let mut p = panel();
    // A two-column window spans the last visible row and the first hidden one.
    cmd(&mut p, 0x2a, &[0, 9, 0, 10]);
    cmd(&mut p, 0x2b, &[1, 103, 1, 104]);
    cmd(&mut p, 0x2c, &[0xf8, 0]);
    cmd(&mut p, 0x3c, &[7, 224, 0, 31, 0xff, 0xff]);
    let hidden = 360 * 360 + 9;
    assert_eq!(&p.gram[hidden..hidden + 2], &[[0, 0, 255], [255; 3]]);
    let row = p.render().unwrap();
    assert_eq!(&row[..4], &[103, 1, 1, 0]);
    assert_eq!(&row[44..52], &[255, 0, 0, 255, 0, 255, 0, 255]);

    // MY maps addresses 29 and 30 to RAM rows 360 and 359.
    cmd(&mut p, 0x36, &[0x80]);
    cmd(&mut p, 0x2b, &[0, 29, 0, 30]);
    cmd(&mut p, 0x2c, &[0, 1, 0, 2, 0, 3, 0, 4]);
    let visible = 359 * 360 + 9;
    assert_eq!(&p.gram[hidden..hidden + 2], &[[0, 0, 8], [0, 0, 16]]);
    assert_eq!(&p.gram[visible..visible + 2], &[[0, 0, 24], [0, 0, 33]]);
}

#[test]
fn pin_reset_shortens_the_default_window_without_clearing_hidden_rows() {
    let mut p = panel();
    // Set only CASET. The default RASET ends at 389 on power-up.
    cmd(&mut p, 0x2a, &[0; 4]);
    cmd(&mut p, 0x2c, &[0xff; 390 * 2]);
    assert_eq!(p.gram[389 * 360], [255; 3]);
    assert_eq!(p.unsupported, 0);

    p.on_pins(128, 0);
    p.on_pins(128 | (1 << 18), 1);
    cmd(&mut p, 0x11, &[]);
    // A two-byte RGB565 pixel is incomplete in the 18-bit reset format.
    cmd(&mut p, 0x2c, &[0xf8, 0]);
    assert_eq!(p.gram[0], [255; 3]);

    cmd(&mut p, 0x3a, &[0x55]);
    cmd(&mut p, 0x2a, &[0; 4]);
    cmd(&mut p, 0x2c, &[0; 361 * 2]);
    assert_eq!(p.gram[359 * 360], [0; 3]);
    assert_eq!(p.gram[360 * 360], [255; 3]);
}

#[test]
fn software_reset_keeps_orientation_and_format_but_resets_the_window() {
    let mut p = panel();
    cmd(&mut p, 0x36, &[0x60]); // MV and MX
    cmd(&mut p, 0x2a, &[0, 101, 0, 103]);
    cmd(&mut p, 0x2b, &[0, 141, 0, 142]);
    cmd(&mut p, 0x2c, &[0xf8, 0]);
    cmd(&mut p, 1, &[]);
    assert!(!p.lit());
    assert_eq!(p.gram[101 * 360 + 218], [255, 0, 0]);

    // Default MV window is 390 columns wide. Continue into column 389
    // and then the next page, with no new MADCTL or COLMOD command.
    cmd(&mut p, 0x11, &[]);
    cmd(&mut p, 0x2c, &[0x07, 0xe0]);
    assert_eq!(p.gram[359], [0, 255, 0]);
    cmd(&mut p, 0x3c, &[0; 388 * 2]);
    cmd(&mut p, 0x3c, &[0, 31, 0xff, 0xff]);
    assert_eq!(p.gram[389 * 360 + 359], [0, 0, 255]);
    assert_eq!(p.gram[358], [255; 3]);

    p.on_pins(128, 0);
    p.on_pins(128 | (1 << 18), 1);
    cmd(&mut p, 0x11, &[]);
    cmd(&mut p, 0x3a, &[0x55]);
    cmd(&mut p, 0x2c, &[0xff, 0xe0]);
    assert_eq!(p.gram[0], [255, 255, 0]);
    assert_eq!(p.gram[389 * 360 + 359], [0, 0, 255]);
    assert_eq!(p.unsupported, 0);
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
    assert_eq!(p.gram[0], [255, 0, 0]);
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
    assert_eq!(p.gram[0], [255, 0, 0]);

    send(&mut p, 1, &[2, 0], false);
    send(&mut p, 1, &[0x32, 0, 44, 0], true);
    send(&mut p, 1, &[0xff], true);
    send(&mut p, 4, &[0, 0], false);
    assert_eq!(p.unsupported, 2);
    assert_eq!(p.gram[0], [255, 0, 0]);
    cmd(&mut p, 44, &[0, 31]);
    assert_eq!(p.gram[0], [0, 0, 255]);
}

#[test]
fn colmod_selects_future_writes_independently_of_rgb_interface() {
    let mut p = panel();
    cmd(&mut p, 0x3a, &[0x65]);
    cmd(&mut p, 0x2c, &[0x84, 0x11]);
    cmd(&mut p, 0x3a, &[0x56]);
    cmd(&mut p, 0x3c, &[0x04, 0x80, 0xfc, 0xff, 0x03, 0x07]);
    cmd(&mut p, 0x3a, &[0x05]);
    cmd(&mut p, 0x3c, &[0x19, 0x67]);
    assert_eq!(p.unsupported, 0);
    assert_eq!(
        p.render().unwrap()[8..24],
        [132, 130, 140, 255, 4, 130, 255, 255, 255, 0, 4, 255, 24, 44, 57, 255]
    );
    cmd(&mut p, 0x36, &[8]);
    cmd(&mut p, 0x20, &[]);
    assert_eq!(
        p.render().unwrap()[8..16],
        [115, 125, 123, 255, 0, 125, 251, 255]
    );
}

#[test]
fn quad_rgb666_carries_only_while_selected() {
    let mut p = panel();
    cmd(&mut p, 0x3a, &[0x66]);
    send(&mut p, 1, &[0x32, 0, 0x2c, 0], true);
    send(&mut p, 4, &[0x54], true);
    send(&mut p, 4, &[0xa8, 0x40, 0x7c, 0x80], true);
    send(&mut p, 4, &[0x84, 0xfc, 0xfc], false);
    assert_eq!(p.unsupported, 1);
    cmd(&mut p, 0x3c, &[0, 0, 4]);
    assert_eq!(
        p.render().unwrap()[8..20],
        [85, 170, 65, 255, 125, 130, 134, 255, 0, 0, 4, 255]
    );
}

#[test]
fn invalid_format_and_clock_rewind_isolate_partial_writes() {
    let mut p = panel();
    cmd(&mut p, 0x3a, &[0x57]);
    cmd(&mut p, 0x2c, &[0xff; 6]);
    assert_eq!(p.unsupported, 2);
    assert!(p.render().is_none());

    cmd(&mut p, 0x3a, &[6]);
    p.poll(100);
    send(&mut p, 1, &[2, 0, 0x2c, 0, 0xfc, 0], true);
    p.poll(0);
    send(&mut p, 1, &[0], false);
    assert_eq!(p.unsupported, 3);
    assert!(p.render().is_none());
    cmd(&mut p, 0x2c, &[0, 4, 0]);
    assert_eq!(p.render().unwrap()[8..12], [0, 4, 0, 255]);
}

fn receive(p: &mut Panel, dummy_cycles: u32) -> Option<u8> {
    let reply = p
        .on_bus(&BusRequest {
            correlation_id: 42,
            op: Some(bus_request::Op::Spi(SpiTransfer {
                dummy_cycles,
                rx_lines: 1,
                rx_len: 1,
                ..Default::default()
            })),
        })
        .unwrap();
    assert_eq!(reply.correlation_id, 42);
    assert_eq!(reply.op, BusOp::Spi as i32);
    assert_eq!(reply.data.len(), usize::from(reply.ack));
    reply.data.first().copied()
}

fn read(p: &mut Panel, reg: u8) -> Option<u8> {
    send(p, 1, &[0x0b, 0, reg, 0], true);
    receive(p, 8)
}

#[test]
fn register_reads_follow_reset_and_page_selection() {
    let mut p = panel();
    cmd(&mut p, 0x36, &[0x48]);
    cmd(&mut p, 0x3a, &[0x56]);
    cmd(&mut p, 0xf0, &[1]);
    cmd(&mut p, 0xf1, &[1]);
    cmd(&mut p, 0x36, &[0]);
    assert_eq!(read(&mut p, 11), None);
    cmd(&mut p, 0xf1, &[16]);
    cmd(&mut p, 0xf0, &[0]);
    assert_eq!(read(&mut p, 11), Some(0x48));
    assert_eq!(read(&mut p, 13), Some(0x20));
    cmd(&mut p, 1, &[]);
    assert_eq!(read(&mut p, 11), Some(0x48));
    assert_eq!(read(&mut p, 12), Some(0x56));
    assert_eq!(read(&mut p, 13), Some(0));

    p.on_pins(128, 0);
    assert_eq!(read(&mut p, 12), None);
    p.on_pins(128 | (1 << 18), 1);
    assert_eq!(read(&mut p, 11), Some(0));
    assert_eq!(read(&mut p, 12), Some(6));
}

#[test]
fn fastread_requires_a_selected_header_and_eight_dummy_clocks() {
    let mut p = panel();
    for clocks in [0, 7, 9] {
        send(&mut p, 1, &[11, 0, 12, 0], true);
        assert_eq!(receive(&mut p, clocks), None);
    }
    send(&mut p, 1, &[11, 0, 12, 0], false);
    assert_eq!(receive(&mut p, 8), None);
    p.poll(10);
    send(&mut p, 1, &[11, 0, 12, 0], true);
    p.poll(0);
    assert_eq!(receive(&mut p, 8), None);
    assert_eq!(read(&mut p, 4), None);
    assert_eq!(read(&mut p, 12), Some(0x55));
    assert!(p.render().is_none());
}
