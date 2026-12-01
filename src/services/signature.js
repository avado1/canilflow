// Canvas de Assinatura Digital para o Termo de Hospedagem (mouse e touch)

let isDrawing = false;
let hasStroke = false;
let boundCanvasId = null;

function getPos(canvas, e) {
  const rect = canvas.getBoundingClientRect();
  const touch = e.touches?.[0] || e.changedTouches?.[0];
  const clientX = touch ? touch.clientX : e.clientX;
  const clientY = touch ? touch.clientY : e.clientY;
  return {
    x: (clientX - rect.left) * (canvas.width / rect.width),
    y: (clientY - rect.top) * (canvas.height / rect.height)
  };
}

export function initSignaturePad(canvasId = 'preSignatureCanvas') {
  const canvas = document.getElementById(canvasId);
  if (!canvas || boundCanvasId === canvasId) return;
  boundCanvasId = canvasId;

  const ctx = canvas.getContext('2d');
  ctx.lineWidth = 2.4;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#0f172a';

  const start = (e) => {
    e.preventDefault();
    isDrawing = true;
    hasStroke = true;
    const { x, y } = getPos(canvas, e);
    ctx.beginPath();
    ctx.moveTo(x, y);
  };

  const move = (e) => {
    if (!isDrawing) return;
    e.preventDefault();
    const { x, y } = getPos(canvas, e);
    ctx.lineTo(x, y);
    ctx.stroke();
  };

  const end = () => {
    isDrawing = false;
  };

  canvas.addEventListener('mousedown', start);
  canvas.addEventListener('mousemove', move);
  window.addEventListener('mouseup', end);

  canvas.addEventListener('touchstart', start, { passive: false });
  canvas.addEventListener('touchmove', move, { passive: false });
  canvas.addEventListener('touchend', end);
}

export function clearSignaturePad(canvasId = 'preSignatureCanvas') {
  const canvas = document.getElementById(canvasId);
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  hasStroke = false;
}

export function hasSignatureDrawn() {
  return hasStroke;
}

export function getSignatureBlob(canvasId = 'preSignatureCanvas') {
  const canvas = document.getElementById(canvasId);
  if (!canvas || !hasStroke) return Promise.resolve(null);
  return new Promise((resolve) => {
    // Cria fundo branco para ficar legível tanto no modo escuro quanto em PDF
    const exportCanvas = document.createElement('canvas');
    exportCanvas.width = canvas.width;
    exportCanvas.height = canvas.height;
    const ctx = exportCanvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, exportCanvas.width, exportCanvas.height);
    ctx.drawImage(canvas, 0, 0);
    exportCanvas.toBlob((blob) => resolve(blob), 'image/png');
  });
}
