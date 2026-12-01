import QRCode from 'qrcode';

/**
 * Gerador local de BR Code Pix (Padrão EMVCo / Banco Central do Brasil)
 * 100% client-side — nenhum dado financeiro ou chave Pix é enviado a serviços externos.
 */
function stripAccents(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9 \-./]/g, '')
    .trim();
}

function tlv(id, value) {
  const str = String(value);
  const len = String(str.length).padStart(2, '0');
  return `${id}${len}${str}`;
}

function crc16CCITT(payload) {
  let crc = 0xFFFF;
  for (let i = 0; i < payload.length; i++) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xFFFF;
      } else {
        crc = (crc << 1) & 0xFFFF;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

export function generatePixPayload({
  pixKey,
  merchantName = 'CANILFLOW HOTEL',
  merchantCity = 'BRASILIA',
  amount = 0,
  txid = 'CANILFLOW'
}) {
  const cleanKey = String(pixKey || '').trim();
  if (!cleanKey) return '';

  const name = (stripAccents(merchantName).toUpperCase() || 'CANILFLOW').slice(0, 25);
  const city = (stripAccents(merchantCity).toUpperCase() || 'BRASILIA').slice(0, 15);
  const cleanTxid = (stripAccents(txid).replace(/\s+/g, '') || '***').slice(0, 25);

  const merchantAccount = tlv('26', tlv('00', 'br.gov.bcb.pix') + tlv('01', cleanKey));
  const numAmount = Number(amount || 0);
  const amountField = numAmount > 0 ? tlv('54', numAmount.toFixed(2)) : '';
  const additionalData = tlv('62', tlv('05', cleanTxid));

  const body =
    tlv('00', '01') +
    merchantAccount +
    tlv('52', '0000') +
    tlv('53', '986') +
    amountField +
    tlv('58', 'BR') +
    tlv('59', name) +
    tlv('60', city) +
    additionalData +
    '6304';

  return body + crc16CCITT(body);
}

export async function generatePixQrDataUrl(pixPayload) {
  if (!pixPayload) return '';
  try {
    return await QRCode.toDataURL(pixPayload, {
      width: 240,
      margin: 2,
      color: { dark: '#0f172a', light: '#ffffff' }
    });
  } catch (err) {
    console.warn('[Pix] Falha ao gerar QR Code:', err);
    return '';
  }
}
