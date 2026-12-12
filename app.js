const elements = {
  emptyState: document.querySelector('#empty-state'),
  editor: document.querySelector('#editor'),
  input: document.querySelector('#audio-input'),
  dropZone: document.querySelector('#drop-zone'),
  changeFile: document.querySelector('#change-file'),
  loadError: document.querySelector('#load-error'),
  fileName: document.querySelector('#file-name'),
  fileMeta: document.querySelector('#file-meta'),
  fileFormat: document.querySelector('#file-format'),
  exportFormat: document.querySelector('#export-format'),
  saveLabel: document.querySelector('#save-label'),
  canvas: document.querySelector('#waveform'),
  waveformContainer: document.querySelector('#waveform-container'),
  selectionStart: document.querySelector('#selection-start'),
  selectionEnd: document.querySelector('#selection-end'),
  selectionDuration: document.querySelector('#selection-duration'),
  selectAll: document.querySelector('#select-all'),
  clearSelection: document.querySelector('#clear-selection'),
  zoomOut: document.querySelector('#zoom-out'),
  zoomIn: document.querySelector('#zoom-in'),
  zoomFit: document.querySelector('#zoom-fit'),
  zoomLevel: document.querySelector('#zoom-level'),
  zoomValue: document.querySelector('#zoom-value'),
  viewportNavigation: document.querySelector('#viewport-navigation'),
  viewportScroll: document.querySelector('#viewport-scroll'),
  visibleStart: document.querySelector('#visible-start'),
  visibleEnd: document.querySelector('#visible-end'),
  play: document.querySelector('#play-button'),
  stop: document.querySelector('#stop-button'),
  save: document.querySelector('#save-button'),
  status: document.querySelector('#status-message')
};

const AudioContextClass = window.AudioContext || window.webkitAudioContext;
let context = null;
const canvasContext = elements.canvas.getContext('2d');
const state = {
  buffer: null,
  fileName: '',
  start: 0,
  end: 0,
  peaks: [],
  canvasWidth: 0,
  canvasHeight: 0,
  drag: null,
  source: null,
  startedAt: 0,
  playhead: null,
  animationFrame: null,
  resizeFrame: null,
  viewportFrame: null,
  fileDialogOpen: false,
  exporting: false,
  zoom: 1,
  viewStart: 0,
  viewDuration: 0
};

function formatTime(seconds) {
  const safeSeconds = Math.max(0, seconds || 0);
  const minutes = Math.floor(safeSeconds / 60);
  const secs = Math.floor(safeSeconds % 60);
  const milliseconds = Math.floor((safeSeconds % 1) * 1000);
  return `${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(milliseconds).padStart(3, '0')}`;
}

function formatRulerTime(seconds, interval) {
  const minutes = Math.floor(seconds / 60);
  const secs = seconds % 60;
  if (interval < 1) return `${String(minutes).padStart(2, '0')}:${secs.toFixed(1).padStart(4, '0')}`;
  return `${String(minutes).padStart(2, '0')}:${String(Math.round(secs)).padStart(2, '0')}`;
}

function setStatus(message, type = '') {
  elements.status.textContent = message;
  elements.status.className = `status-message ${type}`.trim();
}

function updateSelectionUI() {
  elements.selectionStart.textContent = formatTime(state.start);
  elements.selectionEnd.textContent = formatTime(state.end);
  elements.selectionDuration.textContent = formatTime(state.end - state.start);
  const hasSelection = state.buffer && state.end - state.start >= 1 / state.buffer.sampleRate;
  elements.play.disabled = !hasSelection;
  elements.save.disabled = !hasSelection || state.exporting;
  elements.clearSelection.disabled = !hasSelection;
  drawWaveform();
}

function stopPlayback() {
  if (state.source) {
    state.source.onended = null;
    state.source.stop();
    state.source.disconnect();
    state.source = null;
  }
  if (state.animationFrame) cancelAnimationFrame(state.animationFrame);
  state.animationFrame = null;
  state.playhead = null;
  elements.stop.disabled = true;
  elements.play.querySelector('span').textContent = '播放选区';
  drawWaveform();
}

function animatePlayhead() {
  if (!state.source || !state.buffer) return;
  state.playhead = Math.min(state.end, state.startedAt + (context.currentTime - state.playbackStartedAt));
  drawWaveform();
  state.animationFrame = requestAnimationFrame(animatePlayhead);
}

async function playSelection() {
  if (!state.buffer || state.end <= state.start || state.exporting) return;
  stopPlayback();
  try {
    const source = context.createBufferSource();
    source.buffer = state.buffer;
    source.connect(context.destination);
    state.source = source;
    state.startedAt = state.start;
    state.playbackStartedAt = context.currentTime;
    state.playhead = state.start;
    elements.stop.disabled = false;
    elements.play.querySelector('span').textContent = '重新播放';
    source.onended = () => {
      if (state.source === source) stopPlayback();
    };
    source.start(0, state.start, state.end - state.start);
    animatePlayhead();
    await context.resume();
  } catch (error) {
    stopPlayback();
    setStatus(`播放失败：${error.message}`, 'error');
  }
}

function timeToX(time) {
  return (time - state.viewStart) / state.viewDuration * state.canvasWidth;
}

function xToTime(x) {
  const time = state.viewStart + x / state.canvasWidth * state.viewDuration;
  return Math.max(0, Math.min(state.buffer.duration, time));
}

function updateViewportUI() {
  if (!state.buffer) return;
  const viewEnd = Math.min(state.buffer.duration, state.viewStart + state.viewDuration);
  const zoomText = state.zoom < 10 ? Number(state.zoom.toFixed(1)) : Math.round(state.zoom);
  elements.zoomValue.value = `${zoomText}×`;
  elements.zoomLevel.value = Math.round(state.zoom);
  elements.zoomOut.disabled = state.zoom <= 1;
  elements.zoomIn.disabled = state.zoom >= 100;
  elements.zoomFit.disabled = state.zoom <= 1;
  elements.viewportNavigation.hidden = state.zoom <= 1;
  elements.visibleStart.textContent = formatTime(state.viewStart);
  elements.visibleEnd.textContent = formatTime(viewEnd);
  const scrollRange = state.buffer.duration - state.viewDuration;
  elements.viewportScroll.value = scrollRange > 0 ? Math.round(state.viewStart / scrollRange * 1000) : 0;
}

function refreshViewport() {
  updateViewportUI();
  calculatePeaks();
  drawWaveform();
}

function scheduleViewportRefresh() {
  updateViewportUI();
  if (state.viewportFrame) return;
  state.viewportFrame = requestAnimationFrame(() => {
    state.viewportFrame = null;
    calculatePeaks();
    drawWaveform();
  });
}

function setZoom(value, anchorTime) {
  if (!state.buffer) return;
  const oldDuration = state.viewDuration;
  const anchor = anchorTime === undefined ? state.viewStart + oldDuration / 2 : anchorTime;
  const anchorRatio = Math.max(0, Math.min(1, (anchor - state.viewStart) / oldDuration));
  state.zoom = Math.max(1, Math.min(100, value));
  state.viewDuration = state.buffer.duration / state.zoom;
  state.viewStart = Math.max(0, Math.min(state.buffer.duration - state.viewDuration, anchor - anchorRatio * state.viewDuration));
  scheduleViewportRefresh();
}

function getRulerInterval(duration) {
  const intervals = [0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600];
  return intervals.find(interval => duration / interval <= 9) || Math.ceil(duration / 9 / 3600) * 3600;
}

function drawWaveform() {
  const width = state.canvasWidth;
  const height = state.canvasHeight;
  if (!width || !height) return;
  canvasContext.clearRect(0, 0, width, height);
  canvasContext.fillStyle = '#0d100c';
  canvasContext.fillRect(0, 0, width, height);
  if (!state.buffer || !state.peaks.length) return;

  const rulerHeight = 35;
  const waveTop = 55;
  const waveBottom = height - 47;
  const center = (waveTop + waveBottom) / 2;
  const amplitude = (waveBottom - waveTop) / 2;
  const interval = getRulerInterval(state.viewDuration);
  const viewEnd = state.viewStart + state.viewDuration;
  const firstTick = Math.ceil(state.viewStart / interval) * interval;

  canvasContext.strokeStyle = '#20261d';
  canvasContext.fillStyle = '#5d6756';
  canvasContext.lineWidth = 1;
  canvasContext.font = '9px "DM Mono", monospace';
  canvasContext.textAlign = 'center';
  for (let time = firstTick; time <= viewEnd + interval / 1000; time += interval) {
    const x = Math.round(timeToX(time)) + .5;
    if (x < 0 || x > width) continue;
    canvasContext.beginPath();
    canvasContext.moveTo(x, rulerHeight);
    canvasContext.lineTo(x, waveBottom);
    canvasContext.stroke();
    if (x > 18 && x < width - 18) canvasContext.fillText(formatRulerTime(time, interval), x, 20);
  }
  canvasContext.beginPath();
  canvasContext.moveTo(0, rulerHeight + .5);
  canvasContext.lineTo(width, rulerHeight + .5);
  canvasContext.stroke();

  const startX = timeToX(state.start);
  const endX = timeToX(state.end);
  canvasContext.fillStyle = 'rgba(199, 243, 107, .035)';
  canvasContext.fillRect(startX, rulerHeight, endX - startX, waveBottom - rulerHeight);

  const gradient = canvasContext.createLinearGradient(0, waveTop, 0, waveBottom);
  gradient.addColorStop(0, '#d6ff88');
  gradient.addColorStop(.5, '#b7e75e');
  gradient.addColorStop(1, '#789d39');
  canvasContext.fillStyle = gradient;
  for (let x = 0; x < state.peaks.length; x++) {
    const peak = state.peaks[x];
    const top = center - peak.max * amplitude;
    const bottom = center - peak.min * amplitude;
    const outside = x < startX || x > endX;
    canvasContext.globalAlpha = outside ? .23 : .92;
    canvasContext.fillRect(x, top, 1, Math.max(1, bottom - top));
  }
  canvasContext.globalAlpha = 1;

  canvasContext.strokeStyle = 'rgba(199,243,107,.16)';
  canvasContext.beginPath();
  canvasContext.moveTo(0, center + .5);
  canvasContext.lineTo(width, center + .5);
  canvasContext.stroke();

  if (startX >= 0 && startX <= width) drawSelectionHandle(startX, rulerHeight, waveBottom);
  if (endX >= 0 && endX <= width) drawSelectionHandle(endX, rulerHeight, waveBottom);

  if (state.playhead !== null && state.playhead >= state.viewStart && state.playhead <= viewEnd) {
    const x = timeToX(state.playhead);
    canvasContext.strokeStyle = '#f5ffe8';
    canvasContext.lineWidth = 1;
    canvasContext.beginPath();
    canvasContext.moveTo(x + .5, rulerHeight);
    canvasContext.lineTo(x + .5, waveBottom);
    canvasContext.stroke();
    canvasContext.fillStyle = '#f5ffe8';
    canvasContext.beginPath();
    canvasContext.moveTo(x - 4, rulerHeight);
    canvasContext.lineTo(x + 4, rulerHeight);
    canvasContext.lineTo(x, rulerHeight + 5);
    canvasContext.closePath();
    canvasContext.fill();
  }
}

function drawSelectionHandle(x, top, bottom) {
  canvasContext.strokeStyle = '#c7f36b';
  canvasContext.lineWidth = 1.5;
  canvasContext.beginPath();
  canvasContext.moveTo(x, top);
  canvasContext.lineTo(x, bottom);
  canvasContext.stroke();
  canvasContext.fillStyle = '#c7f36b';
  canvasContext.fillRect(x - 3, top + 4, 6, 14);
  canvasContext.fillRect(x - 3, bottom - 18, 6, 14);
}

function calculatePeaks() {
  if (!state.buffer || !state.canvasWidth) return;
  const channels = Array.from({ length: state.buffer.numberOfChannels }, (_, index) => state.buffer.getChannelData(index));
  const sampleRate = state.buffer.sampleRate;
  const firstFrame = Math.max(0, Math.floor(state.viewStart * sampleRate));
  const lastFrame = Math.min(state.buffer.length, Math.ceil((state.viewStart + state.viewDuration) * sampleRate));
  const visibleFrames = Math.max(1, lastFrame - firstFrame);
  const width = Math.floor(state.canvasWidth);
  const peaks = new Array(width);
  for (let x = 0; x < width; x++) {
    const start = firstFrame + Math.floor(x / width * visibleFrames);
    const end = Math.max(start + 1, firstFrame + Math.floor((x + 1) / width * visibleFrames));
    let min = 1;
    let max = -1;
    for (const samples of channels) {
      for (let index = start; index < Math.min(end, lastFrame); index++) {
        const value = samples[index];
        if (value < min) min = value;
        if (value > max) max = value;
      }
    }
    peaks[x] = { min, max };
  }
  state.peaks = peaks;
}

function resizeCanvas() {
  if (!state.buffer) return;
  const rectangle = elements.waveformContainer.getBoundingClientRect();
  const ratio = window.devicePixelRatio || 1;
  state.canvasWidth = Math.floor(rectangle.width);
  state.canvasHeight = Math.floor(rectangle.height);
  elements.canvas.width = Math.floor(state.canvasWidth * ratio);
  elements.canvas.height = Math.floor(state.canvasHeight * ratio);
  canvasContext.setTransform(ratio, 0, 0, ratio, 0, 0);
  if (state.viewportFrame) cancelAnimationFrame(state.viewportFrame);
  state.viewportFrame = null;
  refreshViewport();
}

function readWavSampleRate(arrayBuffer) {
  const view = new DataView(arrayBuffer);
  const readText = offset => String.fromCharCode(view.getUint8(offset), view.getUint8(offset + 1), view.getUint8(offset + 2), view.getUint8(offset + 3));
  if (view.byteLength < 12 || readText(0) !== 'RIFF' || readText(8) !== 'WAVE') throw new Error('Invalid WAV header');
  let offset = 12;
  while (offset + 8 <= view.byteLength) {
    const chunkSize = view.getUint32(offset + 4, true);
    if (readText(offset) === 'fmt ' && offset + 24 <= view.byteLength) return view.getUint32(offset + 12, true);
    offset += 8 + chunkSize + (chunkSize % 2);
  }
  throw new Error('Missing WAV format chunk');
}

function readMp3SampleRate(arrayBuffer) {
  const view = new DataView(arrayBuffer);
  for (let offset = 0; offset + 4 <= view.byteLength; offset++) {
    const first = view.getUint8(offset);
    const second = view.getUint8(offset + 1);
    if (first !== 0xff || (second & 0xe0) !== 0xe0) continue;
    const version = (second >> 3) & 3;
    const layer = (second >> 1) & 3;
    const third = view.getUint8(offset + 2);
    const bitrate = (third >> 4) & 15;
    const sampleRateIndex = (third >> 2) & 3;
    if (version === 1 || layer !== 1 || bitrate === 0 || bitrate === 15 || sampleRateIndex === 3) continue;
    const baseSampleRate = [44100, 48000, 32000][sampleRateIndex];
    return version === 3 ? baseSampleRate : version === 2 ? baseSampleRate / 2 : baseSampleRate / 4;
  }
  throw new Error('Missing MP3 audio frame');
}

async function loadFile(file) {
  if (!file) return;
  const extension = file.name.split('.').pop().toLowerCase();
  if (!['wav', 'mp3'].includes(extension)) {
    elements.loadError.textContent = '请选择 WAV 或 MP3 格式的音频文件。';
    elements.loadError.hidden = false;
    return;
  }
  elements.loadError.hidden = true;
  stopPlayback();
  try {
    const arrayBuffer = await file.arrayBuffer();
    const sampleRate = extension === 'wav' ? readWavSampleRate(arrayBuffer) : readMp3SampleRate(arrayBuffer);
    if (context) await context.close();
    context = new AudioContextClass({ sampleRate });
    const audioBuffer = await context.decodeAudioData(arrayBuffer);
    state.buffer = audioBuffer;
    state.fileName = file.name;
    state.start = 0;
    state.end = audioBuffer.duration;
    state.zoom = 1;
    state.viewStart = 0;
    state.viewDuration = audioBuffer.duration;
    elements.fileName.textContent = file.name;
    elements.fileName.title = file.name;
    elements.fileFormat.textContent = extension.toUpperCase();
    const size = file.size >= 1024 * 1024 ? `${(file.size / 1024 / 1024).toFixed(1)} MB` : `${(file.size / 1024).toFixed(1)} KB`;
    elements.fileMeta.textContent = `${formatTime(audioBuffer.duration)}  ·  ${(audioBuffer.sampleRate / 1000).toFixed(1)} kHz  ·  ${audioBuffer.numberOfChannels === 1 ? '单声道' : `${audioBuffer.numberOfChannels} 声道`}  ·  ${size}`;
    elements.emptyState.hidden = true;
    elements.editor.hidden = false;
    setStatus('已选中全部音频，可以播放或保存。');
    resizeCanvas();
    updateSelectionUI();
    elements.canvas.focus({ preventScroll: true });
  } catch (error) {
    elements.loadError.textContent = '无法读取这个音频文件，请确认它是有效的 WAV 或 MP3 文件。';
    elements.loadError.hidden = false;
    elements.emptyState.hidden = false;
    elements.editor.hidden = true;
    state.buffer = null;
  }
}

function pointerTime(event) {
  const rectangle = elements.canvas.getBoundingClientRect();
  return xToTime(event.clientX - rectangle.left);
}

elements.canvas.addEventListener('pointerdown', event => {
  if (!state.buffer || event.button !== 0) return;
  stopPlayback();
  const time = pointerTime(event);
  const startDistance = Math.abs(timeToX(time) - timeToX(state.start));
  const endDistance = Math.abs(timeToX(time) - timeToX(state.end));
  if (startDistance <= 9 || endDistance <= 9) {
    const type = startDistance <= endDistance ? 'start' : 'end';
    state.drag = { type, anchor: type === 'start' ? state.end : state.start };
  } else {
    state.start = time;
    state.end = time;
    state.drag = { type: 'new', anchor: time };
  }
  elements.canvas.setPointerCapture(event.pointerId);
  updateSelectionUI();
});

elements.canvas.addEventListener('pointermove', event => {
  if (!state.drag || !state.buffer) return;
  const time = pointerTime(event);
  if (state.drag.type === 'new') {
    state.start = Math.min(state.drag.anchor, time);
    state.end = Math.max(state.drag.anchor, time);
  } else {
    state.start = Math.min(state.drag.anchor, time);
    state.end = Math.max(state.drag.anchor, time);
  }
  updateSelectionUI();
});

function finishSelection() {
  if (!state.drag) return;
  const wasNew = state.drag.type === 'new';
  state.drag = null;
  if (wasNew && state.end === state.start) {
    const clickTime = state.start;
    state.start = Math.max(0, Math.min(clickTime, state.buffer.duration - 1));
    state.end = Math.min(state.buffer.duration, state.start + 1);
  }
  updateSelectionUI();
  setStatus(`已选择 ${formatTime(state.end - state.start)}，可播放确认后保存。`);
}

function clearSelectedAudio() {
  if (!state.buffer || state.end <= state.start || state.exporting) return;
  stopPlayback();
  const startFrame = Math.floor(state.start * state.buffer.sampleRate);
  const endFrame = Math.min(state.buffer.length, Math.ceil(state.end * state.buffer.sampleRate));
  for (let channel = 0; channel < state.buffer.numberOfChannels; channel++) {
    state.buffer.getChannelData(channel).fill(0, startFrame, endFrame);
  }
  refreshViewport();
  setStatus(`已将 ${formatTime(state.end - state.start)} 的选区静音，音频总时长保持不变。`, 'success');
}

function openFileDialog() {
  if (state.fileDialogOpen || state.exporting) return;
  state.fileDialogOpen = true;
  stopPlayback();
  elements.input.click();
}

elements.canvas.addEventListener('pointerup', finishSelection);
elements.canvas.addEventListener('pointercancel', () => { state.drag = null; });
elements.input.addEventListener('change', event => {
  state.fileDialogOpen = false;
  const file = event.target.files[0];
  event.target.value = '';
  loadFile(file);
});
elements.input.addEventListener('cancel', () => { state.fileDialogOpen = false; });
window.addEventListener('focus', () => {
  setTimeout(() => { state.fileDialogOpen = false; }, 0);
});
elements.dropZone.addEventListener('click', openFileDialog);
elements.changeFile.addEventListener('click', openFileDialog);
elements.dropZone.addEventListener('keydown', event => {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    openFileDialog();
  }
});
['dragenter', 'dragover'].forEach(type => elements.dropZone.addEventListener(type, event => {
  event.preventDefault();
  elements.dropZone.classList.add('dragging');
}));
['dragleave', 'drop'].forEach(type => elements.dropZone.addEventListener(type, event => {
  event.preventDefault();
  elements.dropZone.classList.remove('dragging');
}));
elements.dropZone.addEventListener('drop', event => loadFile(event.dataTransfer.files[0]));
elements.zoomIn.addEventListener('click', () => setZoom(state.zoom * 2));
elements.zoomOut.addEventListener('click', () => setZoom(state.zoom / 2));
elements.zoomFit.addEventListener('click', () => setZoom(1));
elements.zoomLevel.addEventListener('input', () => setZoom(Number(elements.zoomLevel.value)));
elements.viewportScroll.addEventListener('input', () => {
  if (!state.buffer || state.zoom <= 1) return;
  const scrollRange = state.buffer.duration - state.viewDuration;
  state.viewStart = Number(elements.viewportScroll.value) / 1000 * scrollRange;
  scheduleViewportRefresh();
});
elements.canvas.addEventListener('wheel', event => {
  if (!state.buffer || (!event.ctrlKey && !event.metaKey)) return;
  event.preventDefault();
  setZoom(state.zoom * (event.deltaY < 0 ? 1.25 : 0.8), pointerTime(event));
}, { passive: false });
elements.clearSelection.addEventListener('click', clearSelectedAudio);
elements.selectAll.addEventListener('click', () => {
  if (!state.buffer) return;
  stopPlayback();
  state.start = 0;
  state.end = state.buffer.duration;
  updateSelectionUI();
  setStatus('已选中全部音频。');
});
elements.play.addEventListener('click', playSelection);
elements.stop.addEventListener('click', stopPlayback);
function createWavBlob(startFrame, endFrame) {
  const sampleRate = state.buffer.sampleRate;
  const channelCount = state.buffer.numberOfChannels;
  const frameCount = endFrame - startFrame;
  const bytesPerSample = 2;
  const dataSize = frameCount * channelCount * bytesPerSample;
  const arrayBuffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(arrayBuffer);
  const writeText = (offset, text) => {
    for (let index = 0; index < text.length; index++) view.setUint8(offset + index, text.charCodeAt(index));
  };
  writeText(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeText(8, 'WAVE');
  writeText(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channelCount, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * channelCount * bytesPerSample, true);
  view.setUint16(32, channelCount * bytesPerSample, true);
  view.setUint16(34, 16, true);
  writeText(36, 'data');
  view.setUint32(40, dataSize, true);
  const channels = Array.from({ length: channelCount }, (_, index) => state.buffer.getChannelData(index));
  let offset = 44;
  for (let frame = startFrame; frame < endFrame; frame++) {
    for (let channel = 0; channel < channelCount; channel++) {
      const sample = Math.max(-1, Math.min(1, channels[channel][frame]));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }
  return new Blob([arrayBuffer], { type: 'audio/wav' });
}

function createPcm16(samples, startFrame, endFrame) {
  const pcm = new Int16Array(endFrame - startFrame);
  for (let frame = startFrame; frame < endFrame; frame++) {
    const sample = Math.max(-1, Math.min(1, samples[frame]));
    pcm[frame - startFrame] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
  }
  return pcm;
}

async function createMp3Blob(startFrame, endFrame) {
  if (!window.lamejs) throw new Error('MP3 编码器加载失败，请刷新页面后重试。');
  const channelCount = state.buffer.numberOfChannels;
  if (channelCount > 2) throw new Error('MP3 仅支持单声道或双声道，多声道音频请导出为 WAV。');
  const encoder = new window.lamejs.Mp3Encoder(channelCount, state.buffer.sampleRate, 192);
  const channels = Array.from({ length: channelCount }, (_, index) => state.buffer.getChannelData(index));
  const mp3Chunks = [];
  const blockSize = 1152;
  let blockCount = 0;
  for (let offset = startFrame; offset < endFrame; offset += blockSize) {
    const blockEnd = Math.min(endFrame, offset + blockSize);
    const left = createPcm16(channels[0], offset, blockEnd);
    const right = channelCount === 2 ? createPcm16(channels[1], offset, blockEnd) : null;
    const encoded = channelCount === 2 ? encoder.encodeBuffer(left, right) : encoder.encodeBuffer(left);
    if (encoded.length > 0) mp3Chunks.push(new Int8Array(encoded));
    blockCount++;
    if (blockCount % 40 === 0) await new Promise(resolve => setTimeout(resolve, 0));
  }
  const finalChunk = encoder.flush();
  if (finalChunk.length > 0) mp3Chunks.push(new Int8Array(finalChunk));
  return new Blob(mp3Chunks, { type: 'audio/mpeg' });
}

async function exportSelection() {
  if (!state.buffer || state.end <= state.start || state.exporting) return;
  stopPlayback();
  state.exporting = true;
  elements.save.disabled = true;
  elements.changeFile.disabled = true;
  elements.exportFormat.disabled = true;
  elements.saveLabel.textContent = '正在导出…';
  const format = elements.exportFormat.value;
  const fileName = state.fileName;
  const selectionDuration = state.end - state.start;
  const startFrame = Math.floor(state.start * state.buffer.sampleRate);
  const endFrame = Math.min(state.buffer.length, Math.ceil(state.end * state.buffer.sampleRate));
  try {
    setStatus(format === 'mp3' ? '正在编码 MP3，请稍候…' : '正在导出 WAV…');
    const blob = format === 'mp3' ? await createMp3Blob(startFrame, endFrame) : createWavBlob(startFrame, endFrame);
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const baseName = fileName.replace(/\.(wav|mp3)$/i, '');
    link.href = url;
    link.download = `${baseName}_选段.${format}`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    const formatDescription = format === 'mp3' ? 'MP3（192 kbps）' : 'WAV（16-bit PCM）';
    setStatus(`已导出 ${formatTime(selectionDuration)} 的 ${formatDescription} 音频。`, 'success');
  } catch (error) {
    setStatus(`导出失败：${error.message}`, 'error');
  } finally {
    state.exporting = false;
    elements.changeFile.disabled = false;
    elements.exportFormat.disabled = false;
    elements.saveLabel.textContent = '保存选区';
    updateSelectionUI();
  }
}

elements.save.addEventListener('click', exportSelection);

window.addEventListener('resize', () => {
  if (state.resizeFrame) cancelAnimationFrame(state.resizeFrame);
  state.resizeFrame = requestAnimationFrame(resizeCanvas);
});
window.addEventListener('keydown', event => {
  const isSpace = event.code === 'Space' || event.key === ' ' || event.key === 'Spacebar';
  if (!state.buffer || !isSpace || ['INPUT', 'TEXTAREA', 'BUTTON'].includes(document.activeElement.tagName)) return;
  event.preventDefault();
  if (state.source) stopPlayback();
  else playSelection();
});
