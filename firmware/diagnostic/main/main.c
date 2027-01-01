#include "audio.h"
#include "driver/gpio.h"
#include "driver/i2c_master.h"
#include "driver/ledc.h"
#include "driver/rmt_tx.h"
#include "driver/sdmmc_host.h"
#include "driver/spi_master.h"
#include "driver/usb_serial_jtag.h"
#include "esp_adc/adc_oneshot.h"
#include "esp_rom_crc.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "hal/sdmmc_periph.h"
#include "sdmmc_cmd.h"
#include "soc/sdmmc_struct.h"
#include <inttypes.h>
#include <stdatomic.h>
#include <stdio.h>
#include <string.h>

static spi_device_handle_t panel;
static unsigned seq;
static atomic_uint edges[20];

static void edge(void *arg) { atomic_fetch_add(&edges[(unsigned)arg], 1); }

static void watch(int p) {
  gpio_config_t cfg = {.pin_bit_mask = 1ULL << p,
                       .mode = GPIO_MODE_INPUT,
                       .pull_up_en = p != 19,
                       .pull_down_en = p == 19,
                       .intr_type =
                           p < 4 ? GPIO_INTR_ANYEDGE : GPIO_INTR_NEGEDGE};
  ESP_ERROR_CHECK(gpio_config(&cfg));
  ESP_ERROR_CHECK(gpio_isr_handler_add(p, edge, (void *)p));
}

static void tx(unsigned cmd, const uint8_t *bytes, size_t n) {
  const bool quad = cmd == 44;
  spi_transaction_t t = {.cmd = quad ? 0x32 : 2,
                         .addr = cmd << 8,
                         .flags = quad ? SPI_TRANS_MODE_QIO : 0,
                         .length = n * 8,
                         .tx_buffer = bytes};
  ESP_ERROR_CHECK(spi_device_polling_transmit(panel, &t));
}

static void dot(int x, int y, unsigned color) {
  tx(42, (uint8_t[]){x >> 8, x, x >> 8, x}, 4);
  tx(43, (uint8_t[]){y >> 8, y, y >> 8, y}, 4);
  tx(44, (uint8_t[]){color >> 8, color}, 2);
}

static void event(const char *kind, int a, int b, int c) {
  char s[80];
  int n = snprintf(s, sizeof(s), "@F1 %u %s %d %d %d\n", seq++, kind, a, b, c);
  if (usb_serial_jtag_write_bytes(s, n, 50) != n)
    abort();
}

static int panel_read(uint8_t reg) {
  spi_transaction_ext_t t = {
      .base = {.cmd = 0x0b,
               .addr = reg << 8,
               .rxlength = 8,
               .flags = SPI_TRANS_USE_RXDATA | SPI_TRANS_VARIABLE_DUMMY},
      .dummy_bits = 8};
  ESP_ERROR_CHECK(spi_device_polling_transmit(panel, &t.base));
  return t.base.rx_data[0];
}

static void panel_report(void) {
  int mad = panel_read(0x0b);
  int format = panel_read(0x0c);
  event("panel", mad, format, panel_read(0x0d));
}

static void panel_probe(void) {
  tx(0x36, (uint8_t[]){0xa8}, 1);
  tx(0x3a, (uint8_t[]){0x65}, 1);
  panel_report();

  tx(0x36, (uint8_t[]){0}, 1);
  tx(0x3a, (uint8_t[]){0x55}, 1);
  panel_report();
}

// Board pins are independent of the virtual wiring under test.
static void light_ring(void) {
  // Twelve GRB triples, most significant bit first.
  static const uint8_t grb[][3] = {
      {0x00, 0xff, 0x00}, {0xff, 0x00, 0x00}, {0x00, 0x00, 0xff},
      {0x23, 0x01, 0x45}, {0x89, 0x67, 0xab}, {0xcd, 0xef, 0x12},
      {0x80, 0x40, 0x20}, {0x10, 0x08, 0x04}, {0x02, 0x01, 0x80},
      {0x55, 0xaa, 0x33}, {0xcc, 0x66, 0x99}, {0x34, 0x12, 0x56},
  };
  rmt_tx_channel_config_t config = {
      .gpio_num = 61,
      .clk_src = RMT_CLK_SRC_DEFAULT,
      .resolution_hz = 10000000,
      .mem_block_symbols = 48,
      .trans_queue_depth = 1,
      .flags.with_dma = false,
  };
  // WS2812E-1313, p. 4. Each tick is 100 ns at 10 MHz.
  rmt_bytes_encoder_config_t bits = {
      .bit0 = {.level0 = 1, .duration0 = 3, .duration1 = 10},
      .bit1 = {.level0 = 1, .duration0 = 8, .duration1 = 7},
      .flags.msb_first = true,
  };
  // Keep GPIO61 assigned for this boot. Deleting the channel lets DIN
  // rise, adding a leading bit to the next frame after a chip reset.
  static rmt_channel_handle_t channel;
  rmt_encoder_handle_t encoder;
  ESP_ERROR_CHECK(rmt_new_tx_channel(&config, &channel));
  ESP_ERROR_CHECK(rmt_new_bytes_encoder(&bits, &encoder));
  ESP_ERROR_CHECK(rmt_enable(channel));
  rmt_transmit_config_t tx = {.flags.eot_level = 0};
  ESP_ERROR_CHECK(rmt_transmit(channel, encoder, grb, sizeof(grb), &tx));
  ESP_ERROR_CHECK(rmt_tx_wait_all_done(channel, 50));
  ESP_ERROR_CHECK(rmt_disable(channel));
  ESP_ERROR_CHECK(rmt_del_encoder(encoder));
}

static void start_panel(void) {
  gpio_config_t outputs = {.pin_bit_mask = (1ULL << 18) | (1ULL << 9),
                           .mode = GPIO_MODE_OUTPUT};
  ESP_ERROR_CHECK(gpio_config(&outputs));
  ESP_ERROR_CHECK(gpio_set_level(18, 0));
  ESP_ERROR_CHECK(gpio_set_level(9, 0));
  vTaskDelay(pdMS_TO_TICKS(20));
  ESP_ERROR_CHECK(gpio_set_level(18, 1));
  ESP_ERROR_CHECK(gpio_set_level(9, 1));
  vTaskDelay(pdMS_TO_TICKS(120));

  ledc_timer_config_t timer = {.speed_mode = LEDC_LOW_SPEED_MODE,
                               .timer_num = LEDC_TIMER_0,
                               .duty_resolution = LEDC_TIMER_10_BIT,
                               .freq_hz = 5000,
                               .clk_cfg = LEDC_AUTO_CLK};
  ESP_ERROR_CHECK(ledc_timer_config(&timer));
  ledc_channel_config_t backlight = {.gpio_num = 7,
                                     .speed_mode = LEDC_LOW_SPEED_MODE,
                                     .channel = LEDC_CHANNEL_0,
                                     .timer_sel = LEDC_TIMER_0,
                                     .duty = 700};
  ESP_ERROR_CHECK(ledc_channel_config(&backlight));
}

// Read back the mux function and matrix output selector on each pad.
static void report_spi_pins(void) {
  printf("SPI pins");
  for (int p = 11; p <= 17; p++) {
    gpio_io_config_t io;
    ESP_ERROR_CHECK(gpio_get_io_config(p, &io));
    printf(" %d:%u/%u", p, (unsigned)io.fun_sel, (unsigned)io.sig_out);
  }
  printf("\n");
}

static void probe_sdmmc(void) {
  sdmmc_host_t host = SDMMC_HOST_DEFAULT();
  host.slot = SDMMC_HOST_SLOT_0;
  sdmmc_slot_config_t slot = {.clk = 24,
                              .cmd = 25,
                              .d0 = 20,
                              .d1 = 21,
                              .d2 = 22,
                              .d3 = 23,
                              .width = 4,
                              .cd = SDMMC_SLOT_NO_CD,
                              .wp = SDMMC_SLOT_NO_WP};
  ESP_ERROR_CHECK(sdmmc_host_init());
  ESP_ERROR_CHECK(sdmmc_host_init_slot(host.slot, &slot));

  sdmmc_card_t card;
  esp_err_t err = sdmmc_card_init(&host, &card);
  if (err == ESP_OK) {
    static _Alignas(64) uint8_t blocks[2 * 512];
    ESP_ERROR_CHECK(sdmmc_read_sectors(&card, blocks, 7, 2));
    // The emulated card can report the same SSR width in one-bit mode.
    printf("SDMMC slot=%d width=%u ctype=%" PRIx32 " ssr=%u crc=%08" PRIx32
           "\n",
           card.host.slot, 1u << card.log_bus_width, SDMMC.ctype.val,
           (unsigned)card.ssr.cur_bus_width,
           esp_rom_crc32_le(0, blocks, sizeof(blocks)));
  } else {
    printf("SDMMC init %s\n", esp_err_to_name(err));
  }
  ESP_ERROR_CHECK(sdmmc_host_deinit_slot(host.slot));
  // ESP-IDF 6.1 reserves D3 as a GPIO to enter SD mode. Slot teardown
  // disables its output but leaves that reservation for the next probe.
  ESP_ERROR_CHECK(gpio_reset_pin(sdmmc_slot_gpio_num[host.slot].d3));
}

static uint8_t read_go(i2c_master_dev_handle_t haptic) {
  uint8_t go;
  ESP_ERROR_CHECK(
      i2c_master_transmit_receive(haptic, (uint8_t[]){0x0c}, 1, &go, 1, 50));
  return go;
}

static void probe_haptic(i2c_master_bus_handle_t bus) {
  i2c_device_config_t cfg = {.dev_addr_length = I2C_ADDR_BIT_LEN_7,
                             .device_address = 0x5a,
                             .scl_speed_hz = 100000};
  i2c_master_dev_handle_t haptic;
  ESP_ERROR_CHECK(i2c_master_bus_add_device(bus, &cfg, &haptic));

  // Internal trigger, LRA feedback and library 6. Use TI's timed waits
  // for completion so the check needs no estimate of a ROM effect's length.
  const uint8_t mode[] = {0x01, 0};
  const uint8_t feedback[] = {0x1a, 0xb6};
  const uint8_t sequence[] = {0x03, 6, 0x82, 0x84, 0};
  const uint8_t start[] = {0x0c, 1}, stop[] = {0x0c, 0};
  ESP_ERROR_CHECK(i2c_master_transmit(haptic, mode, sizeof(mode), 50));
  ESP_ERROR_CHECK(i2c_master_transmit(haptic, feedback, sizeof(feedback), 50));
  ESP_ERROR_CHECK(i2c_master_transmit(haptic, sequence, sizeof(sequence), 50));
  uint8_t regs[6];
  ESP_ERROR_CHECK(
      i2c_master_transmit_receive(haptic, mode, 1, regs, sizeof(regs), 50));
  ESP_ERROR_CHECK(i2c_master_transmit(haptic, start, sizeof(start), 50));
  vTaskDelay(pdMS_TO_TICKS(35));
  uint8_t busy = read_go(haptic);
  vTaskDelay(pdMS_TO_TICKS(40));
  uint8_t done = read_go(haptic);

  // Cancel a click, wait and second click well before the wait could expire.
  const uint8_t clicks[] = {0x04, 1, 0x8a, 1, 0};
  ESP_ERROR_CHECK(i2c_master_transmit(haptic, clicks, sizeof(clicks), 50));
  ESP_ERROR_CHECK(i2c_master_transmit(haptic, start, sizeof(start), 50));
  uint8_t active = read_go(haptic);
  ESP_ERROR_CHECK(i2c_master_transmit(haptic, stop, sizeof(stop), 50));
  uint8_t cancelled = read_go(haptic);
  printf("DRV2605L mode=%u library=%u sequence=%02x,%02x,%02x go=%u,%u "
         "cancel=%u,%u\n",
         regs[0], regs[2], regs[3], regs[4], regs[5], busy, done, active,
         cancelled);
  ESP_ERROR_CHECK(i2c_master_bus_rm_device(haptic));
}

static void sample_rail(void) {
  // P_CONN routes BAT_ADC to GPIO51. P_PWR divides the switched supply.
  const int pin = 51;
  adc_unit_t unit;
  adc_channel_t channel;
  ESP_ERROR_CHECK(adc_oneshot_io_to_channel(pin, &unit, &channel));
  adc_oneshot_unit_init_cfg_t init = {.unit_id = unit};
  adc_oneshot_unit_handle_t adc;
  ESP_ERROR_CHECK(adc_oneshot_new_unit(&init, &adc));
  adc_oneshot_chan_cfg_t cfg = {.atten = ADC_ATTEN_DB_0,
                                .bitwidth = ADC_BITWIDTH_DEFAULT};
  ESP_ERROR_CHECK(adc_oneshot_config_channel(adc, channel, &cfg));
  int raw;
  ESP_ERROR_CHECK(adc_oneshot_read(adc, channel, &raw));
  ESP_ERROR_CHECK(adc_oneshot_del_unit(adc));
  printf("ADC gpio=%d unit=%d channel=%d raw=%d\n", pin, unit + 1, channel,
         raw);
}

void app_main(void) {
  usb_serial_jtag_driver_config_t usb = {.rx_buffer_size = 512,
                                         .tx_buffer_size = 512};
  ESP_ERROR_CHECK(usb_serial_jtag_driver_install(&usb));

  probe_sdmmc();
  start_panel();
  light_ring();
  ESP_ERROR_CHECK(gpio_install_isr_service(0));
  watch(19);
  watch(2);
  watch(3);
  watch(8);

  spi_bus_config_t bus = {.sclk_io_num = 12,
                          .data0_io_num = 14,
                          .data1_io_num = 15,
                          .data2_io_num = 16,
                          .data3_io_num = 17,
                          .data4_io_num = -1,
                          .data5_io_num = -1,
                          .data6_io_num = -1,
                          .data7_io_num = -1,
                          .flags = SPICOMMON_BUSFLAG_QUAD};
  ESP_ERROR_CHECK(spi_bus_initialize(SPI2_HOST, &bus, SPI_DMA_CH_AUTO));
  spi_device_interface_config_t cfg = {.command_bits = 8,
                                       .address_bits = 24,
                                       .clock_speed_hz = 10000000,
                                       .spics_io_num = 13,
                                       .queue_size = 1,
                                       .flags = SPI_DEVICE_HALFDUPLEX};
  ESP_ERROR_CHECK(spi_bus_add_device(SPI2_HOST, &cfg, &panel));

  report_spi_pins();
  tx(17, (uint8_t[]){0}, 1);
  vTaskDelay(125);
  tx(58, (uint8_t[]){85}, 1);
  tx(33, (uint8_t[]){0}, 1);
  tx(41, (uint8_t[]){0}, 1);
  dot(179, 180, 0xf800);
  dot(180, 180, 0x07e0);
  tx(53, (uint8_t[]){0}, 1);

  i2c_master_bus_config_t ic = {.i2c_port = 0,
                                .sda_io_num = 10,
                                .scl_io_num = 11,
                                .clk_source = I2C_CLK_SRC_DEFAULT,
                                .glitch_ignore_cnt = 7,
                                .flags.enable_internal_pullup = true};
  i2c_master_bus_handle_t i2c;
  ESP_ERROR_CHECK(i2c_new_master_bus(&ic, &i2c));
  i2c_device_config_t device = {.dev_addr_length = I2C_ADDR_BIT_LEN_7,
                                .device_address = 0x15,
                                .scl_speed_hz = 100000};
  i2c_master_dev_handle_t touch;
  ESP_ERROR_CHECK(i2c_master_bus_add_device(i2c, &device, &touch));

  report_spi_pins();
  uint8_t id;
  ESP_ERROR_CHECK(
      i2c_master_transmit_receive(touch, (uint8_t[]){167}, 1, &id, 1, 50));
  probe_haptic(i2c);

  for (int i = 0; i < 100 && edges[19] < 2; i++)
    vTaskDelay(1);
  event("ready", id, edges[19] >= 2, 0);

  unsigned seen[9] = {0};
  int count = 0, x = 0, y = 0, down = 0;
  while (1) {
    for (int p = 2; p <= 3; p++) {
      unsigned n = edges[p];
      if (n == seen[p])
        continue;
      if (n != seen[p] + 1)
        event("loss", p, n, seen[p]);
      seen[p] = n;
      int active = !gpio_get_level(p);
      if (active) {
        count += p == 2 ? 1 : -1;
        dot(180, 180, count ? 31 : 0x07e0);
      }
      event("dial", p, active, count);
    }

    unsigned t = edges[8];
    if (t != seen[8]) {
      seen[8] = t;
      uint8_t r[5];
      ESP_ERROR_CHECK(
          i2c_master_transmit_receive(touch, (uint8_t[]){2}, 1, r, 5, 50));
      int d = r[0] & 15, xx = ((r[1] & 15) << 8) | r[2],
          yy = ((r[3] & 15) << 8) | r[4];
      if (d != down || (d && (xx != x || yy != y))) {
        if (down)
          dot(x, y, 0);
        if (d)
          dot(xx, yy, 65535);
        x = xx;
        y = yy;
        down = d;
        event("touch", down, x, y);
      }
    }

    uint8_t b;
    int n = usb_serial_jtag_read_bytes(&b, 1, 1);
    if (n == 1) {
      if (b == 'A' || b == 'T')
        probe_audio(b == 'T');
      if (b == 'R')
        panel_probe();
      if (b == 'S')
        probe_sdmmc();
      if (b == 'V')
        sample_rail();
      event("sync", b, count, down);
    }
  }
}
