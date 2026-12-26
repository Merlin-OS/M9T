/* Carte de démonstration : une petite console de jeu inventée, écrite au
 * format GenCAD. Elle ne reproduit aucun produit existant.
 */
var SondeDemo = (function () {
  'use strict';

  const W = 5200;
  const H = 3400;

  function file() {
    const shapes = new Map();
    const comps = [];
    const devices = new Map();
    const nodes = new Map();
    const tests = [];

    const shape = (name, pins) => { if (!shapes.has(name)) shapes.set(name, pins); return name; };
    const two = (name, d, stack) => shape(name, [['1', stack, -d, 0], ['2', stack, d, 0]]);
    const row = (n, pitch, stack) => shape('CONN' + n + 'P' + pitch + stack, Array.from({ length: n }, (_, i) => [String(i + 1), stack, (i - (n - 1) / 2) * pitch, 0]));
    const qfn = (n, pitch) => {
      const side = n / 4;
      const h = (side * pitch) / 2 + 20;
      const at = (i) => (i - (side - 1) / 2) * pitch;
      const pins = [];
      for (let k = 0; k < n; k++) {
        const i = k % side;
        const s = Math.floor(k / side);
        pins.push([String(k + 1), 'P12', ...[[-h, -at(i)], [at(i), -h], [h, at(i)], [-at(i), h]][s]]);
      }
      pins.push([String(n + 1), 'P60', 0, 0]);
      return shape('QFN' + n, pins);
    };
    const ROWS = 'ABCDEFGHJKLMNPRTUVWY';
    const bga = (nx, ny, pitch) => {
      const pins = [];
      for (let r = 0; r < ny; r++) for (let c = 0; c < nx; c++) pins.push([ROWS[r] + (c + 1), 'P16', (c - (nx - 1) / 2) * pitch, ((ny - 1) / 2 - r) * pitch]);
      return shape('BGA' + nx * ny, pins);
    };
    const C04 = two('0402', 19, 'P18');
    const C06 = two('0603', 30, 'P30');
    const C12 = two('1206', 62, 'P50');
    const IND = two('IND', 110, 'P80');
    const SO8 = shape('SO8', [1, 2, 3, 4, 5, 6, 7, 8].map((n) => [String(n), 'P24', n < 5 ? -106 : 106, n < 5 ? 125 - n * 50 : n * 50 - 325]));

    const add = (name, form, x, y, rot, value, nets, side) => {
      comps.push({ name, form, x, y, rot, side: side || 'TOP', value });
      devices.set('D_' + name, value);
      shapes.get(form).forEach((pin, i) => {
        const net = nets[i];
        if (!net) return;
        if (!nodes.has(net)) nodes.set(net, []);
        nodes.get(net).push(name + ' ' + pin[0]);
      });
    };
    const count = {};
    const next = (p) => p + (count[p] = (count[p] || (p === 'C' ? 1000 : 100)) + 1);
    // Remplit les broches restantes d'une puce avec des masses et des NC.
    const fill = (n, nets) => Array.from({ length: n }, (_, i) => nets[i] || (i % 5 === 0 ? 'GND' : ''));

    // Entrée USB-C, fusible, interrupteur, chargeur.
    add('J1', row(12, 30, 'P16'), 110, 2700, 90, 'USB-C', ['GND', 'VBUS_IN', 'USB_CC1', 'USB_DP', 'USB_DN', 'USB_SBU1', 'USB_SBU2', 'USB_DN', 'USB_DP', 'USB_CC2', 'VBUS_IN', 'GND']);
    add('F1', C12, 420, 2800, 0, '5A 32V', ['VBUS_IN', 'VBUS_FUSED']);
    add('D1', C06, 420, 2560, 0, 'TVS 22V', ['GND', 'VBUS_IN']);
    add('Q1', SO8, 760, 2700, 0, 'NMOS 30V', ['VBUS_FUSED', 'VBUS_FUSED', 'VBUS_FUSED', 'CHG_ACGATE', 'VBUS_CHG', 'VBUS_CHG', 'VBUS_CHG', 'VBUS_CHG']);
    add('U2', qfn(32, 20), 1200, 2700, 0, 'Chargeur USB-C', [...fill(32, ['VBUS_CHG', 'VBUS_CHG', 'CHG_ACGATE', 'SW_CHG', 'SW_CHG', '', 'VSYS', 'VSYS', 'VBAT', 'VBAT', '', 'I2C0_SDA', 'I2C0_SCL', 'CHG_INT_L', 'USB_CC1', '', 'USB_CC2', 'BAT_NTC', 'CHG_REGN']), 'GND']);
    add('L1', IND, 1640, 2700, 0, '2,2 µH', ['SW_CHG', 'VSYS']);
    add('J2', row(6, 60, 'P30'), 110, 1800, 90, 'Batterie', ['VBAT', 'VBAT', 'BAT_NTC', 'BAT_ID', 'GND', 'GND']);
    for (let i = 0; i < 4; i++) add(next('C'), C06, 1060 + i * 80, 2400, 90, '10 µF', [i < 2 ? 'VBUS_CHG' : 'CHG_REGN', 'GND']);
    for (let i = 0; i < 5; i++) add(next('C'), C06, 1500 + i * 80, 2400, 90, '22 µF', ['VSYS', 'GND']);
    for (let i = 0; i < 3; i++) add(next('C'), C06, 330 + i * 80, 1800, 90, '10 µF', ['VBAT', 'GND']);

    // Alimentation générale : une bobine par tension.
    add('U3', qfn(48, 20), 1050, 1600, 0, 'PMIC', [...fill(48, ['VSYS', 'VSYS', 'SW_3V3', 'SW_3V3', 'VSYS', '', 'SW_1V8', 'SW_1V8', 'VSYS', 'SW_1V1', 'SW_1V1', 'VSYS', 'SW_CORE', 'SW_CORE', 'SW_CORE', '', 'VSYS', 'PP3V3', 'PP1V8', 'PP1V1', 'PP_CORE', '', 'PMIC_EN', 'PMIC_PGOOD', 'I2C0_SDA', 'I2C0_SCL', 'PMIC_INT_L', 'SYS_RESET_L', 'PWR_BTN_L']), 'GND']);
    [['L2', 'SW_3V3', 'PP3V3', '1 µH'], ['L3', 'SW_1V8', 'PP1V8', '1 µH'], ['L4', 'SW_1V1', 'PP1V1', '0,47 µH'], ['L5', 'SW_CORE', 'PP_CORE', '0,22 µH']].forEach(([name, a, b, value], i) => {
      const x = 600 + i * 300;
      add(name, IND, x, 1050, 270, value, [a, b]);
      for (let k = 0; k < 3; k++) add(next('C'), C06, x - 80 + k * 80, 760, 90, '22 µF', [b, 'GND']);
    });

    // Mémoire, stockage et flash.
    const ram = (n) => {
      const nets = [];
      for (let i = 0; i < 117; i++) nets.push(i % 4 === 0 ? 'GND' : i % 9 === 0 ? 'PP1V1' : i % 13 === 0 ? 'PP1V8' : i % 4 === 1 && nets.filter((x) => /DQ/.test(x)).length < 16 ? 'DDR' + n + '_DQ' + nets.filter((x) => /DQ/.test(x)).length : i % 4 === 2 && nets.filter((x) => /_CA/.test(x)).length < 10 ? 'DDR' + n + '_CA' + nets.filter((x) => /_CA/.test(x)).length : '');
      return nets;
    };
    add('U4', bga(9, 13, 32), 2450, 2650, 0, 'LPDDR4 16 Gb', ram(0));
    add('U5', bga(9, 13, 32), 2950, 2650, 0, 'LPDDR4 16 Gb', ram(1));
    const emmc = Array.from({ length: 196 }, (_, i) => (i % 7 === 0 ? 'GND' : i % 23 === 0 ? 'PP3V3' : i % 19 === 0 ? 'PP1V8' : ''));
    ['EMMC_CLK', 'EMMC_CMD', 'EMMC_RST_L', 'EMMC_DS', ...Array.from({ length: 8 }, (_, i) => 'EMMC_D' + i)].forEach((n, i) => { emmc[58 + i * 6] = n; });
    add('U6', bga(14, 14, 20), 3700, 2650, 0, 'eMMC 64 Go', emmc);
    add('U7', SO8, 3650, 2000, 0, 'Flash SPI 16 Mo', ['SPI_CS_L', 'SPI_MISO', 'SPI_WP_L', 'GND', 'SPI_MOSI', 'SPI_CLK', 'SPI_HOLD_L', 'PP1V8']);

    // Sortie vidéo.
    const lanes = ['D2_P', 'D2_N', 'D1_P', 'D1_N', 'D0_P', 'D0_N', 'CK_P', 'CK_N'];
    add('U8', qfn(40, 20), 3950, 1150, 0, 'Répéteur HDMI', [...fill(40, [...lanes.map((n) => 'SOC_HDMI_' + n), '', 'PP3V3', ...Array(10).fill(''), ...lanes.map((n) => 'HDMI_AC_' + n), 'PP3V3', 'PP1V1', 'HDMI_SDA', 'HDMI_SCL', 'HDMI_HPD', 'I2C1_SDA', 'I2C1_SCL']), 'GND']);
    lanes.forEach((n, i) => add(next('C'), C04, 4450, 960 + i * 55, 0, '100 nF', ['HDMI_AC_' + n, 'HDMI_' + n]));
    add('J3', row(19, 22, 'P12'), 5090, 1150, 90, 'HDMI', ['HDMI_D2_P', 'GND', 'HDMI_D2_N', 'HDMI_D1_P', 'GND', 'HDMI_D1_N', 'HDMI_D0_P', 'GND', 'HDMI_D0_N', 'HDMI_CK_P', 'GND', 'HDMI_CK_N', 'HDMI_CEC', '', 'HDMI_SCL', 'HDMI_SDA', 'GND', 'PP5V_HDMI', 'HDMI_HPD']);
    add('F2', C06, 4800, 760, 0, '0,5 A', ['PP5V', 'PP5V_HDMI']);

    // Sans fil, horloges, son, connecteurs.
    add('U9', qfn(48, 20), 4550, 2600, 0, 'Wi-Fi / Bluetooth', [...fill(48, ['PP3V3', 'PP1V8', 'SDIO_CLK', 'SDIO_CMD', 'SDIO_D0', 'SDIO_D1', 'SDIO_D2', 'SDIO_D3', 'WIFI_EN', 'BT_EN', '', 'WIFI_XIN', 'WIFI_XOUT', 'RF_ANT0', 'BT_UART_TX', '', 'BT_UART_RX']), 'GND']);
    add('Y2', C12, 4550, 2180, 0, '26 MHz', ['WIFI_XIN', 'WIFI_XOUT']);
    add('J6', row(2, 50, 'P24'), 5000, 2900, 0, 'Antenne', ['RF_ANT0', 'GND']);
    add('Y1', C12, 2700, 1210, 0, '24 MHz', ['SOC_XIN', 'SOC_XOUT']);
    add('U10', qfn(32, 20), 2050, 500, 0, 'Codec audio', [...fill(32, ['PP1V8', 'PP3V3', 'I2S_BCLK', 'I2S_LRCK', 'I2S_DOUT', '', 'I2S_DIN', 'I2C1_SDA', 'I2C1_SCL', 'SPK_L_P', '', 'SPK_L_N', 'SPK_R_P', 'SPK_R_N', 'CODEC_RST_L']), 'GND']);
    add('J7', row(4, 60, 'P30'), 2050, 130, 0, 'Haut-parleurs', ['SPK_L_P', 'SPK_L_N', 'SPK_R_P', 'SPK_R_N']);
    add('J5', row(20, 20, 'P12'), 2900, 120, 0, 'Nappe boutons', ['GND', 'PP3V3', 'PWR_BTN_L', 'VOL_UP_L', 'VOL_DN_L', 'JOY_LX', 'JOY_LY', 'JOY_RX', 'JOY_RY', 'BTN_ROW0', 'BTN_ROW1', 'BTN_ROW2', 'BTN_COL0', 'BTN_COL1', 'BTN_COL2', 'LED_PWM', 'I2C1_SDA', 'I2C1_SCL', 'PP3V3', 'GND']);
    add('J4', row(4, 100, 'T35'), 4300, 160, 0, 'Ventilateur', ['GND', 'PP5V', 'FAN_TACH', 'FAN_PWM']);
    add('U11', SO8, 4700, 420, 0, 'Élévateur 5 V', ['VSYS', 'BOOST_EN', 'GND', 'SW_5V', 'SW_5V', 'PP5V', 'PP5V', 'BOOST_FB']);

    // Résistances de tirage et de liaison.
    const pulls = [['I2C0_SDA', 'PP1V8', '2,2 kΩ'], ['I2C0_SCL', 'PP1V8', '2,2 kΩ'], ['I2C1_SDA', 'PP3V3', '4,7 kΩ'], ['I2C1_SCL', 'PP3V3', '4,7 kΩ'], ['PMIC_INT_L', 'PP1V8', '10 kΩ'], ['CHG_INT_L', 'PP1V8', '10 kΩ'], ['SYS_RESET_L', 'PP1V8', '10 kΩ'], ['PMIC_PGOOD', 'PP1V8', '100 kΩ'], ['SPI_WP_L', 'PP1V8', '10 kΩ'], ['SPI_HOLD_L', 'PP1V8', '10 kΩ'], ['EMMC_CMD', 'PP1V8', '47 kΩ'], ['EMMC_RST_L', 'PP1V8', '10 kΩ'], ['PWR_BTN_L', 'PP3V3', '100 kΩ'], ['VOL_UP_L', 'PP3V3', '100 kΩ'], ['VOL_DN_L', 'PP3V3', '100 kΩ'], ['WIFI_EN', 'GND', '100 kΩ'], ['BT_EN', 'GND', '100 kΩ'], ['BOOST_FB', 'GND', '11 kΩ'], ['BOOST_FB', 'PP5V', '82 kΩ'], ['BAT_ID', 'PP1V8', '10 kΩ']];
    pulls.forEach(([a, b, value], i) => add(next('R'), C04, 3260 + (i % 10) * 45, i < 10 ? 1560 : 1440, 90, value, [a, b]));
    for (let i = 0; i < 8; i++) add(next('C'), C04, 2430 + i * 75, 2330, 90, '1 µF', [i % 2 ? 'PP1V1' : 'PP1V8', 'GND']);
    for (let i = 0; i < 6; i++) add(next('C'), C04, 3560 + i * 55, 2380, 90, '1 µF', [i % 2 ? 'PP3V3' : 'PP1V8', 'GND']);
    for (let i = 0; i < 5; i++) add(next('C'), C04, 3850 + i * 50, 830, 90, '100 nF', [i % 2 ? 'PP1V1' : 'PP3V3', 'GND']);
    for (let i = 0; i < 5; i++) add(next('C'), C04, 1960 + i * 50, 760, 90, '1 µF', [i % 2 ? 'PP1V8' : 'PP3V3', 'GND']);

    // Processeur : alimentations au centre, signaux autour.
    const own = /^(SW_|VBUS|VBAT|VSYS|PP|GND|CHG_ACGATE|CHG_REGN|BAT_|HDMI_AC|HDMI_D|HDMI_C[KE]|RF_|WIFI_X|SPK_|BOOST_FB|USB_CC|USB_SBU)/;
    const signals = [...nodes.keys()].filter((n) => !own.test(n)).sort();
    const balls = [];
    for (let r = 0; r < 20; r++) {
      for (let c = 0; c < 20; c++) {
        const ring = Math.min(r, c, 19 - r, 19 - c);
        if (ring >= 6) balls.push((r + c) % 2 ? 'PP_CORE' : 'GND');
        else if (ring >= 4) balls.push((r * 3 + c) % 4 === 0 ? 'PP1V1' : (r + c) % 3 === 0 ? 'PP1V8' : 'GND');
        else balls.push(null);
      }
    }
    const free = balls.map((b, i) => (b === null ? i : -1)).filter((i) => i >= 0);
    signals.forEach((n, i) => { balls[free[Math.floor((i * free.length) / signals.length)]] = n; });
    add('U1', bga(20, 20, 32), 2700, 1750, 0, 'Processeur', balls.map((b, i) => b || (i % 3 === 0 ? 'GND' : '')));

    // Dessous : découplage sous le processeur et points de test.
    const rails = ['PP_CORE', 'PP_CORE', 'PP1V1', 'PP1V8'];
    for (let r = 0; r < 6; r++) for (let c = 0; c < 9; c++) add(next('C'), C04, 2440 + c * 65, 1510 + r * 95, 90, r % 3 ? '4,7 µF' : '100 nF', [rails[(r + c) % 4], 'GND'], 'BOTTOM');
    ['VBUS_IN', 'VBUS_CHG', 'VSYS', 'VBAT', 'PP5V', 'PP3V3', 'PP1V8', 'PP1V1', 'PP_CORE', 'SYS_RESET_L', 'PMIC_PGOOD', 'BT_UART_TX', 'BT_UART_RX', 'SPI_CLK', 'SPI_MOSI', 'SPI_MISO', 'SPI_CS_L', 'GND'].forEach((net, i) => {
      tests.push('TESTPIN TP' + (i + 1) + ' ' + (900 + (i % 6) * 160) + ' ' + (2050 - Math.floor(i / 6) * 160) + ' ' + net + ' P40 BOTTOM');
    });

    // Écriture du fichier.
    const pads = { P12: [12, 26], P16: [16, 16], P18: [18, 22], P24: [24, 50], P30: [30, 36], P40: [40, 40], P50: [50, 66], P60: [110, 110], P80: [80, 150], T35: [60, 60] };
    const out = ['$HEADER', 'GENCAD 1.4', 'DRAWING "Console de démonstration"', 'UNITS USER 1000', '$ENDHEADER', '$BOARD'];
    const edge = [[0, 120], [120, 0], [W - 120, 0], [W, 120], [W, 1900], [W - 160, 1980], [W - 160, 2240], [W, 2320], [W, H - 120], [W - 120, H], [2200, H], [2120, H - 240], [1500, H - 240], [1420, H], [120, H], [0, H - 120]];
    edge.forEach((p, i) => out.push('LINE ' + p.join(' ') + ' ' + edge[(i + 1) % edge.length].join(' ')));
    for (const [x, y] of [[200, 200], [W - 200, 200], [200, H - 200], [W - 200, H - 200], [2150, 1750]]) out.push(`CIRCLE ${x} ${y} 65`);
    out.push('$ENDBOARD', '$PADS');
    for (const [name, [w, h]] of Object.entries(pads)) out.push(`PAD ${name} RECTANGULAR -1`, `RECTANGLE ${-w / 2} ${-h / 2} ${w} ${h}`);
    out.push('$ENDPADS', '$PADSTACKS');
    for (const name of Object.keys(pads)) {
      const drilled = name[0] === 'T';
      out.push(`PADSTACK ${name} ${drilled ? 35 : 0}`, `PAD ${name} TOP 0 0`);
      if (drilled) out.push(`PAD ${name} BOTTOM 0 0`);
    }
    out.push('$ENDPADSTACKS', '$SHAPES');
    for (const [name, pins] of shapes) {
      out.push('SHAPE ' + name);
      for (const [num, stack, x, y] of pins) out.push(`PIN "${num}" ${stack} ${x} ${y} TOP 0 0`);
    }
    out.push('$ENDSHAPES', '$COMPONENTS');
    for (const c of comps) {
      out.push('COMPONENT ' + c.name, `PLACE ${c.x} ${c.y}`, 'LAYER ' + c.side, 'ROTATION ' + c.rot, `SHAPE ${c.form} ${c.side === 'BOTTOM' ? 'MIRRORY FLIP' : '0 0'}`, 'DEVICE D_' + c.name);
    }
    out.push('$ENDCOMPONENTS', '$DEVICES');
    for (const [name, value] of devices) out.push('DEVICE ' + name, `VALUE "${value}"`);
    out.push('$ENDDEVICES', '$SIGNALS');
    for (const [net, list] of nodes) out.push('SIGNAL ' + net, ...list.map((n) => 'NODE ' + n));
    out.push('$ENDSIGNALS', '$TESTPINS', ...tests, '$ENDTESTPINS');
    return out.join('\r\n') + '\r\n';
  }

  // Mesures d'exemple, pour montrer les verdicts.
  const measures = {
    PP3V3: { d: { r: '0,412', m: '0,003' }, v: { r: '3,3', m: '0' }, note: 'Exemple : ligne en court-circuit' },
    PP1V8: { d: { r: '0,385', m: '0,391' }, v: { r: '1,8', m: '1,79' } },
    PP1V1: { d: { r: '0,214', m: '0,209' } },
    I2C1_SDA: { d: { r: '0,498', m: '0,611' } },
    VSYS: { d: { r: '0,467', m: '0,470' }, v: { r: '7,6', m: '7,58' } },
  };

  return { file, measures };
})();
