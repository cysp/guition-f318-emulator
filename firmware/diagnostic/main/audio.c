// Emulation only. See docs/hardware.md before connecting an F318.
#include "audio.h"
#include "driver/gpio.h"
#include "driver/i2c_master.h"
#include "driver/i2s_std.h"
#include "esp_rom_crc.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "soc/i2s_reg.h"
#include <inttypes.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static void put(i2c_master_dev_handle_t codec, uint8_t reg, uint8_t value) {
  uint8_t data[] = {reg, value};
  ESP_ERROR_CHECK(i2c_master_transmit(codec, data, sizeof(data), 50));
}

static void read_settled(i2s_chan_handle_t rx, void *pcm, size_t size) {
  // Drain earlier samples, including the virtual microphone's 50 ms lead.
  for (int i = 0; i < 6; i++) {
    size_t bytes;
    ESP_ERROR_CHECK(i2s_channel_read(rx, pcm, size, &bytes, 200));
    if (bytes != size)
      abort();
  }
}

static void capture(i2s_chan_handle_t rx) {
  int16_t pcm[256][2];
  read_settled(rx, pcm, sizeof(pcm));
  for (int ch = 0; ch < 2; ch++) {
    int peak = 0, edges = 0;
    for (int i = 0; i < 256; i++) {
      int level = abs(pcm[i][ch]);
      if (level > peak)
        peak = level;
      if ((pcm[i][ch] < 0) != (pcm[(i + 1) % 256][ch] < 0))
        edges++;
    }
    printf("ADC%d peak=%d edges=%d\n", ch + 1, peak, edges);
  }
}

// Normal-polarity I²S, 16-, 24- and 32-bit serial words.
static const uint8_t formats[] = {0x60, 0x00, 0x80};

static void receive(i2c_master_dev_handle_t codec,
                    const i2s_chan_config_t *chan, i2s_std_config_t std) {
  std.gpio_cfg.dout = I2S_GPIO_UNUSED;
  i2s_chan_handle_t rx;
  ESP_ERROR_CHECK(i2s_new_channel(chan, NULL, &rx));
  ESP_ERROR_CHECK(i2s_channel_init_std_mode(rx, &std));
  ESP_ERROR_CHECK(i2s_channel_enable(rx));
  static uint8_t pcm[256 * 2 * 4];
  size_t size = 256 * 2 * (std.slot_cfg.data_bit_width / 8);
  for (size_t i = 0; i < sizeof(formats); i++) {
    put(codec, 0x20, formats[i]);
    read_settled(rx, pcm, size);
    printf("RX conf=%08x conf1=%08x bytes=%u crc=%08" PRIx32 "\n",
           (unsigned)REG_READ(I2S_RX_CONF_REG(0)),
           (unsigned)REG_READ(I2S_RX_CONF1_REG(0)), (unsigned)size,
           esp_rom_crc32_le(0, pcm, size));
  }
  ESP_ERROR_CHECK(i2s_channel_disable(rx));
  ESP_ERROR_CHECK(i2s_del_channel(rx));
}

static void play(i2s_chan_handle_t tx) {
  // Left only, right only, opposite phase and equal phase, then inverted.
  static const int16_t pattern[][2] = {
      {8000, 0},  {0, -4000}, {2000, -2000}, {4000, 4000},
      {-8000, 0}, {0, 4000},  {-2000, 2000}, {-4000, -4000},
  };
  int16_t pcm[64][2];
  for (int i = 0; i < 64; i++)
    for (int ch = 0; ch < 2; ch++)
      pcm[i][ch] = pattern[i % 8][ch];
  size_t bytes;
  ESP_ERROR_CHECK(i2s_channel_write(tx, pcm, sizeof(pcm), &bytes, 100));
  if (bytes != sizeof(pcm))
    abort();
  // Three 4 ms DMA buffers. Let this burst finish before changing controls.
  vTaskDelay(pdMS_TO_TICKS(24));
}

static void burst(i2s_chan_handle_t tx, int width, int frames) {
  static const int32_t pattern[][2] = {
      {0x1234cdef, 0},          {0, -0x23451234}, {0x1234cdef, -0x1234cdef},
      {0x1234cdef, 0x1234cdef}, {-1, -1},         {INT32_MAX, INT32_MIN},
      {0x1c000, 0x2c000},       {0x4000, 0xe000},
  };
  static uint8_t data[96 * 2 * 4];
  // On the little-endian S31 the high bytes come last.
  size_t size = frames * 2 * width;
  for (int i = 0; i < frames; i++)
    for (int ch = 0; ch < 2; ch++)
      memcpy(data + (2 * i + ch) * width,
             (const uint8_t *)&pattern[i % 8][ch] + (4 - width), width);
  size_t bytes;
  ESP_ERROR_CHECK(i2s_channel_write(tx, data, size, &bytes, 100));
  if (bytes != size)
    abort();
  printf("TX conf=%08x conf1=%08x bytes=%u crc=%08" PRIx32 "\n",
         (unsigned)REG_READ(I2S_TX_CONF_REG(0)),
         (unsigned)REG_READ(I2S_TX_CONF1_REG(0)), (unsigned)bytes,
         esp_rom_crc32_le(0, data, size));
  vTaskDelay(pdMS_TO_TICKS(24));
}

static void transmit(i2c_master_dev_handle_t codec,
                     const i2s_chan_config_t *chan, i2s_std_config_t std,
                     int pa) {
  std.gpio_cfg.din = I2S_GPIO_UNUSED;
  i2s_chan_handle_t tx;
  ESP_ERROR_CHECK(i2s_new_channel(chan, &tx, NULL));
  ESP_ERROR_CHECK(i2s_channel_init_std_mode(tx, &std));
  ESP_ERROR_CHECK(i2s_channel_enable(tx));
  int width = std.slot_cfg.data_bit_width / 8;
  int frames = chan->dma_frame_num;
  for (size_t i = 0; i < sizeof(formats); i++) {
    put(codec, 0x40, formats[i]);
    burst(tx, width, frames);
  }
  if (width == 4) {
    put(codec, 0x46, 0xe7); // DAC1 +20 dB
    burst(tx, width, frames);
    put(codec, 0x43, 0x40); // Link DAC2 to DAC1
    burst(tx, width, frames);
    put(codec, 0x40, 0x81); // Mute DAC2
    burst(tx, width, frames);
    put(codec, 0x40, 0x80);
    put(codec, 0x43, 0);
    put(codec, 0x46, 0xbf);
    ESP_ERROR_CHECK(gpio_set_level(pa, 0));
    burst(tx, width, frames);
    ESP_ERROR_CHECK(gpio_set_level(pa, 1));
    burst(tx, width, frames);
    put(codec, 0x44, 0x20);
    burst(tx, width, frames);
    put(codec, 0x44, 0x10);
    burst(tx, width, frames);
    put(codec, 0x44, 0);
    burst(tx, width, frames);
  }
  ESP_ERROR_CHECK(i2s_channel_disable(tx));
  ESP_ERROR_CHECK(i2s_del_channel(tx));
}

static void duplex(i2c_master_dev_handle_t codec, const i2s_chan_config_t *chan,
                   i2s_std_config_t std, int pa) {
  i2s_chan_handle_t tx, rx;
  ESP_ERROR_CHECK(i2s_new_channel(chan, &tx, &rx));
  ESP_ERROR_CHECK(i2s_channel_init_std_mode(rx, &std));
  ESP_ERROR_CHECK(i2s_channel_init_std_mode(tx, &std));
  ESP_ERROR_CHECK(i2s_channel_enable(tx));
  ESP_ERROR_CHECK(i2s_channel_enable(rx));
  capture(rx);
  put(codec, 0x23, 0x10); // Copy ADC1 to the second slot.
  capture(rx);
  put(codec, 0x23, 0);
  put(codec, 0x20, 0x62); // ADC1 muted
  put(codec, 0x28, 0x97); // ADC2 -20 dB
  capture(rx);

  ESP_ERROR_CHECK(gpio_set_level(pa, 1));
  play(tx);
  put(codec, 0x40, 0x62); // DAC1 muted
  play(tx);
  put(codec, 0x40, 0x60);
  put(codec, 0x47, 0x97); // DAC2 -20 dB
  play(tx);
  put(codec, 0x47, 0xbf);
  ESP_ERROR_CHECK(gpio_set_level(pa, 0));
  play(tx);
  ESP_ERROR_CHECK(gpio_set_level(pa, 1));
  play(tx);
  ESP_ERROR_CHECK(gpio_set_level(pa, 0));
  ESP_ERROR_CHECK(i2s_channel_disable(rx));
  ESP_ERROR_CHECK(i2s_channel_disable(tx));
  ESP_ERROR_CHECK(i2s_del_channel(rx));
  ESP_ERROR_CHECK(i2s_del_channel(tx));
  put(codec, 0x28, 0xbf);
}

void probe_audio(bool playback_only) {
  const int pa = 49;
  ESP_ERROR_CHECK(gpio_set_direction(pa, GPIO_MODE_OUTPUT));
  ESP_ERROR_CHECK(gpio_set_level(pa, 0));
  i2c_master_bus_config_t bus_cfg = {.i2c_port = 1,
                                     .sda_io_num = 42,
                                     .scl_io_num = 43,
                                     .clk_source = I2C_CLK_SRC_DEFAULT,
                                     .glitch_ignore_cnt = 7,
                                     .flags.enable_internal_pullup = true};
  i2c_master_bus_handle_t bus;
  ESP_ERROR_CHECK(i2c_new_master_bus(&bus_cfg, &bus));
  i2c_device_config_t dev = {.dev_addr_length = I2C_ADDR_BIT_LEN_7,
                             .device_address = 0x10,
                             .scl_speed_hz = 100000};
  i2c_master_dev_handle_t codec;
  ESP_ERROR_CHECK(i2c_master_bus_add_device(bus, &dev, &codec));
  uint8_t id[2];
  ESP_ERROR_CHECK(i2c_master_transmit_receive(codec, (uint8_t[]){0xfd}, 1, id,
                                              sizeof(id), 50));
  printf("ES8389 id=%02x%02x\n", id[0], id[1]);
  put(codec, 0xf3, 0); // Release isolation before accessing DVDD registers.
  put(codec, 0x00, 0x7e);
  put(codec, 0x72, 0x10); // Differential left and right inputs
  put(codec, 0x73, 0x10);
  put(codec, 0x23, 0);
  put(codec, 0x20, 0x60); // 16-bit I²S, normal polarity
  put(codec, 0x40, 0x60);
  put(codec, 0x27, 0xbf);
  put(codec, 0x28, 0xbf);
  put(codec, 0x46, 0xbf);
  put(codec, 0x47, 0xbf);
  put(codec, 0x00, 1);

  i2s_chan_config_t chan =
      I2S_CHANNEL_DEFAULT_CONFIG(I2S_NUM_0, I2S_ROLE_MASTER);
  chan.dma_desc_num = 3;
  chan.dma_frame_num = 64;
  chan.auto_clear = true;
  i2s_std_config_t std = {.clk_cfg = I2S_STD_CLK_DEFAULT_CONFIG(16000),
                          .slot_cfg = I2S_STD_PHILIPS_SLOT_DEFAULT_CONFIG(
                              I2S_DATA_BIT_WIDTH_16BIT, I2S_SLOT_MODE_STEREO),
                          .gpio_cfg = {.mclk = I2S_GPIO_UNUSED,
                                       .bclk = 44,
                                       .ws = 46,
                                       .dout = 45,
                                       .din = 47}};
  if (playback_only)
    ESP_ERROR_CHECK(gpio_set_level(pa, 1));
  else
    duplex(codec, &chan, std, pa);

  const int widths[][2] = {{16, 16}, {16, 32}, {24, 24}, {24, 32}, {32, 32}};
  for (size_t i = 0; i < sizeof(widths) / sizeof(widths[0]); i++) {
    int bits = widths[i][0], slot = widths[i][1];
    chan.dma_frame_num = bits == 24 ? 96 : 64;
    std.clk_cfg.mclk_multiple =
        bits == 24 ? I2S_MCLK_MULTIPLE_384 : I2S_MCLK_MULTIPLE_256;
    std.slot_cfg.data_bit_width = bits;
    std.slot_cfg.slot_bit_width = slot;
    std.slot_cfg.ws_width = slot;
    if (playback_only)
      transmit(codec, &chan, std, pa);
    else
      receive(codec, &chan, std);
  }
  ESP_ERROR_CHECK(gpio_set_level(pa, 0));
  ESP_ERROR_CHECK(i2c_master_bus_rm_device(codec));
  ESP_ERROR_CHECK(i2c_del_master_bus(bus));
}
