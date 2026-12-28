'use strict';

function extractBoundary(contentType) {
  if (!contentType) return null;
  const match = String(contentType).match(/boundary=(?:"([^"]+)"|([^;\s]+))/i);
  return match ? (match[1] || match[2]) : null;
}

function parseHeaders(headerText) {
  const headers = {};
  for (const line of headerText.split('\r\n')) {
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    headers[key] = line.slice(idx + 1).trim();
  }
  return headers;
}

function parseMultipartBuffer(buffer, contentType) {
  const boundary = extractBoundary(contentType);
  if (!boundary) {
    throw Object.assign(new Error('Missing multipart boundary.'), { statusCode: 400 });
  }

  const delimiter = Buffer.from(`--${boundary}`);
  const headerSep = Buffer.from('\r\n\r\n');
  const fields = {};
  const files = [];

  let cursor = buffer.indexOf(delimiter);
  if (cursor === -1) {
    throw Object.assign(new Error('Malformed multipart payload.'), { statusCode: 400 });
  }

  while (cursor !== -1) {
    const afterDelimiter = cursor + delimiter.length;
    if (buffer.subarray(afterDelimiter, afterDelimiter + 2).toString('ascii') === '--') {
      break;
    }
    const partStart =
      buffer[afterDelimiter] === 0x0d && buffer[afterDelimiter + 1] === 0x0a
        ? afterDelimiter + 2
        : afterDelimiter;

    const nextBoundary = buffer.indexOf(delimiter, partStart);
    if (nextBoundary === -1) break;

    let partEnd = nextBoundary;
    if (partEnd >= 2 && buffer[partEnd - 2] === 0x0d && buffer[partEnd - 1] === 0x0a) {
      partEnd -= 2;
    }

    const part = buffer.subarray(partStart, partEnd);
    const sepIdx = part.indexOf(headerSep);
    if (sepIdx !== -1) {
      const headerText = part.subarray(0, sepIdx).toString('utf8');
      const body = part.subarray(sepIdx + 4);
      const headers = parseHeaders(headerText);
      const disposition = headers['content-disposition'] || '';
      const nameMatch = disposition.match(/name="([^"]+)"/i);
      const filenameMatch = disposition.match(/filename="([^"]*)"/i);
      if (nameMatch) {
        const fieldName = nameMatch[1];
        if (filenameMatch) {
          if (filenameMatch[1]) {
            files.push({
              fieldName,
              filename: filenameMatch[1],
              contentType: headers['content-type'] || 'application/octet-stream',
              data: Buffer.from(body),
            });
          }
        } else {
          fields[fieldName] = body.toString('utf8');
        }
      }
    }

    cursor = nextBoundary;
  }

  return { fields, files };
}

function readBodyBuffer(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let failed = false;

    req.on('data', (chunk) => {
      if (failed) return;
      total += chunk.length;
      if (total > maxBytes) {
        failed = true;
        reject(Object.assign(new Error('Request body too large.'), { statusCode: 413 }));
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (!failed) resolve(Buffer.concat(chunks));
    });

    req.on('error', (err) => {
      if (!failed) {
        failed = true;
        reject(err);
      }
    });
  });
}

module.exports = { parseMultipartBuffer, readBodyBuffer };
