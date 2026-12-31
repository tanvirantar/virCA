export function escapePdfText(text) {
    return String(text ?? '')
        .replace(/\\/g, '\\\\')
        .replace(/\(/g, '\\(')
        .replace(/\)/g, '\\)');
}
export function textToPdfLines(content) {
    const lines = [];
    for (const raw of String(content ?? '').split(/\r?\n/)) {
        if (raw.length <= 95) {
            lines.push(raw);
        }
        else {
            let rest = raw;
            while (rest.length > 95) {
                lines.push(rest.slice(0, 95));
                rest = rest.slice(95);
            }
            lines.push(rest);
        }
    }
    return lines.length ? lines : [''];
}
export function textToPdf(content) {
    const lines = textToPdfLines(content);
    const streamLines = ['BT', '/F1 11 Tf', '72 720 Td', '14 TL'];
    for (let i = 0; i < lines.length; i++) {
        if (i > 0)
            streamLines.push('T*');
        streamLines.push('(' + escapePdfText(lines[i] ?? '') + ') Tj');
    }
    streamLines.push('ET');
    const stream = streamLines.join('\n');
    const objects = [
        '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
        '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
        '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n',
        '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
        '5 0 obj\n<< /Length ' + Buffer.byteLength(stream, 'latin1') + ' >>\nstream\n' + stream + '\nendstream\nendobj\n',
    ];
    let body = '%PDF-1.4\n';
    const offsets = [];
    for (const obj of objects) {
        offsets.push(Buffer.byteLength(body, 'latin1'));
        body += obj;
    }
    const xrefOffset = Buffer.byteLength(body, 'latin1');
    body += 'xref\n0 6\n0000000000 65535 f \n';
    for (const off of offsets)
        body += String(off).padStart(10, '0') + ' 00000 n \n';
    body += 'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' + xrefOffset + '\n%%EOF\n';
    return Buffer.from(body, 'latin1');
}
export const createPdf = textToPdf;
export const generatePdf = textToPdf;
export const pdfFromText = textToPdf;
export const createPdfBuffer = textToPdf;
//# sourceMappingURL=pdf.js.map