'use strict';
const { readSheet } = require('read-excel-file/node');

function parseCSV(text) {
  const rows = [];
  let row = [], field = '', quoted = false, closed = false;
  for (let i = 0; i <= text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === undefined) throw Error('CSV 引号未闭合');
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') { quoted = false; closed = true; }
      else field += c;
      continue;
    }
    if (c === ',' || c === '\n' || c === '\r' || c === undefined) {
      row.push(field); field = ''; closed = false;
      if (c !== ',') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        if (row.some(cell => cell.trim())) rows.push(row);
        row = [];
      }
    } else if (c === '"' && !field && !closed) quoted = true;
    else if (!closed && c !== '"') field += c;
    else if (closed && /\s/.test(c)) continue;
    else throw Error('CSV 引号格式无效');
  }
  return rows;
}

module.exports = { parseCSV, readSheet };
