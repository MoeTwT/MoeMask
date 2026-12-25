'use strict';

// This function also runs in a site's MAIN world. It has no extension references,
// reads only its own test surfaces and returns no image data or audio samples.
globalThis.MoeProbe = async function measure(expectedOrigin, families = [], fontsOnly = false) {
  if (location.origin !== expectedOrigin) return null;

  // Only the fixed sample supplied by the extension. Never call
  // queryLocalFonts, register faces, or return text metrics or font data.
  async function sampleFonts() {
    let ctx;
    const declared = new Set();
    try {
      // Avoid measuring a site's @font-face by name, which might load its URL.
      for (const face of document.fonts) declared.add(face.family.replace(/["']/g, '').toLowerCase());
      ctx = document.createElement('canvas').getContext('2d');
    } catch { /* Width sampling unavailable. */ }
    function width(family) {
      ctx.font = '64px ' + family;
      const n = ctx.measureText('WillimM0 0123 \u5b57\u4f53').width;
      if (!(n > 0 && Number.isFinite(n))) throw Error();
      return n;
    }
    return Promise.all(families.map(async family => {
      let load = null, signal = null;
      try {
        if (ctx && !declared.has(family.toLowerCase())) {
          signal = ['monospace', 'serif'].some(base => width('"' + family + '", ' + base) !== width(base));
        }
      } catch { /* No reliable measurement. */ }
      if (typeof FontFace === 'function') {
        try {
          await new FontFace('MoeMaskSample', 'local("' + family + '")').load();
          load = true;
        } catch (error) {
          if (failure(error) === 'denied') load = 'denied';
          else if (error?.name === 'NetworkError') load = false;
        }
      }
      return [load, signal];
    }));
  }

  async function fonts() {
    if (!families.length) return [];
    let timer;
    try {
      return await Promise.race([sampleFonts(), new Promise(resolve => {
        timer = setTimeout(() => resolve([]), 1500);
      })]);
    } catch { return []; }
    finally { clearTimeout(timer); }
  }
  if (fontsOnly) return fonts();

  function failure(error) {
    return ['SecurityError', 'NotAllowedError'].includes(error?.name) ? 'denied' : 'error';
  }
  function read(getter) {
    try {
      const value = getter();
      if (typeof value === 'string') return value.slice(0, 512);
      if (Number.isFinite(value)) return String(value);
    } catch (error) {
      return failure(error) === 'denied' ? '访问被拒' : '读取失败';
    }
    return '接口不可用';
  }

  // Compare CSS media queries to the values already visible in this document.
  // Avoid searching for exact hidden dimensions or loading any remote resources.
  function media(query) {
    if (typeof matchMedia !== 'function') return undefined;
    const match = matchMedia(query);
    if (match.media === 'not all') return undefined;
    return match.matches ? '相符' : '不符';
  }

  // Compare only existing directly embedded documents that are readable from
  // this top frame. Do not create an iframe, enumerate URLs or read page data.
  function compareFrames() {
    const differences = new Set();
    let count = 0;
    const end = Math.min(window.frames.length, 16);
    for (let i = 0; i < end; ++i) {
      try {
        const frame = window.frames[i];
        if (frame.location.origin !== expectedOrigin || !/^https?:$/.test(frame.location.protocol)) continue;
        const other = frame.navigator;
        const checks = [
          ['UA', other.userAgent === navigator.userAgent],
          ['平台', other.platform === navigator.platform],
          ['语言', other.language === navigator.language],
          ['屏幕', frame.screen.width === screen.width && frame.screen.height === screen.height],
          ['处理器', other.hardwareConcurrency === navigator.hardwareConcurrency],
          ['设备提示', typeof other.userAgentData === typeof navigator.userAgentData],
        ];
        for (const [name, same] of checks) if (!same) differences.add(name);
        count++;
      } catch { /* Cross-origin, sandboxed or no longer attached. */ }
    }
    if (!count) return '未验证';
    return count + ' 个同源框架 · ' + (differences.size ? '差异项 ' + [...differences].join('、') : '所测项目一致');
  }

  const values = {
    frameCheck: read(compareFrames),
    ua: read(() => navigator.userAgent),
    platform: read(() => navigator.platform),
    oscpu: read(() => navigator.oscpu),
    language: read(() => navigator.languages.join(' · ')),
    locale: read(() => Intl.DateTimeFormat().resolvedOptions().locale),
    cssScreen: read(() => media('(device-width: ' + screen.width + 'px) and (device-height: ' + screen.height + 'px)')),
    cssDpr: read(() => media('(resolution: ' + devicePixelRatio + 'dppx)')),
    // Creating a test worker could trigger site CSP reporting. Inspect the
    // exposed constructors and controller only, never register or start one.
    worker: read(() => typeof Worker === 'function' ? '可见' : undefined),
    sharedWorker: read(() => typeof SharedWorker === 'function' ? '可见' : undefined),
    controller: read(() => navigator.serviceWorker ?
      (navigator.serviceWorker.controller ? '已有服务控制页面' : '当前无服务控制页面') : undefined),
    screen: read(() => screen.width + ' × ' + screen.height),
    viewport: read(() => innerWidth + ' × ' + innerHeight),
    dpr: read(() => devicePixelRatio),
    timezone: read(() => Intl.DateTimeFormat().resolvedOptions().timeZone),
    cpu: read(() => navigator.hardwareConcurrency),
    memory: read(() => navigator.deviceMemory),
    touch: read(() => navigator.maxTouchPoints),
  };
  try {
    const hints = navigator.userAgentData;
    values.uaData = hints ? '可读取' : '接口不可用';
    if (hints) {
      values.hints = read(() => hints.brands.map(b => b.brand + ' ' + b.version).join(' · '));
      values.hintPlatform = read(() => hints.platform);
      values.entropy = '接口不可用';
      if (typeof hints.getHighEntropyValues === 'function') {
        values.entropy = '调用失败';
        const high = await hints.getHighEntropyValues(['architecture', 'bitness', 'platformVersion']);
        values.arch = read(() => high.architecture);
        values.bits = read(() => high.bitness);
        values.platformVersion = read(() => high.platformVersion);
        values.entropy = [values.arch, values.bits, values.platformVersion].some(
          value => value && !['接口不可用', '访问被拒', '读取失败'].includes(value)) ?
          '返回数据' : '未返回请求字段';
      }
    }
  } catch (error) {
    values[values.uaData ? 'entropy' : 'uaData'] = failure(error) === 'denied' ? '访问被拒' : '读取失败';
  }

  // FNV-1a is only a short checksum for comparing two local samples.
  function checksum(bytes) {
    let hash = 0x811c9dc5;
    for (const byte of bytes) hash = Math.imul(hash ^ byte, 0x01000193);
    return (hash >>> 0).toString(16).padStart(8, '0');
  }

  function canvas() {
    const surface = document.createElement('canvas');
    surface.width = 160;
    surface.height = 40;
    const ctx = surface.getContext('2d');
    if (!ctx) return 'unavailable';
    ctx.fillStyle = '#5447ce';
    ctx.fillRect(4, 6, 42, 27);
    ctx.fillStyle = '#159b86';
    ctx.font = '19px sans-serif';
    ctx.fillText('Aa 0123 你好', 13.5, 25.5);
    return checksum(ctx.getImageData(0, 0, 160, 40).data);
  }

  function webgl() {
    const surface = document.createElement('canvas');
    surface.width = 48;
    surface.height = 32;
    const gl = surface.getContext('webgl2', {antialias: false});
    if (!gl) return 'unavailable';
    try {
      // Draw one full-screen triangle. A constant clear color would not test
      // the GPU's shader output. Only the detached test canvas is read.
      const program = gl.createProgram();
      function shader(type, code) {
        const item = gl.createShader(type);
        gl.shaderSource(item, '#version 300 es\n' + code);
        gl.compileShader(item);
        gl.attachShader(program, item);
      }
      shader(gl.VERTEX_SHADER, `
        void main() {
          vec2 pos = vec2(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1.);
          gl_Position = vec4(pos, 0., 1.);
        }`);
      shader(gl.FRAGMENT_SHADER, `
        precision mediump float;
        out vec4 color;
        void main() {
          vec2 p = gl_FragCoord.xy / vec2(48., 32.);
          color = vec4(p, sin(23. * length(p - 0.5)) * 0.5 + 0.5, 1.);
        }`);
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return 'error';
      gl.useProgram(program);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      const pixels = new Uint8Array(48 * 32 * 4);
      gl.readPixels(0, 0, 48, 32, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR) return 'error';
      return checksum(pixels);
    } finally {
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  }

  async function audio() {
    if (typeof OfflineAudioContext !== 'function') return 'unavailable';
    const context = new OfflineAudioContext(1, 4096, 44100);
    const tone = context.createOscillator();
    tone.type = 'triangle';
    tone.frequency.value = 987;
    tone.connect(context.createDynamicsCompressor()).connect(context.destination);
    tone.start();
    const buffer = await context.startRendering();
    const samples = buffer.getChannelData(0);
    return checksum(new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength));
  }

  async function twice(test) {
    async function sample() {
      try { return await test(); }
      catch (error) { return failure(error); }
    }
    return [await sample(), await sample()];
  }

  return {values, fonts: await fonts(), canvas: await twice(canvas), webgl: await twice(webgl), audio: await twice(audio)};
};
