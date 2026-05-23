const fs = require('fs');

const html = fs.readFileSync(__dirname + '/portal_stock.html', 'utf8');

// Escape for C string literal
const escaped = html
  .replace(/\\/g, '\\\\')
  .replace(/"/g, '\\"')
  .replace(/\n/g, '\\n"\n"');

const header = `#ifndef INKSIGHT_PORTAL_HTML_H
#define INKSIGHT_PORTAL_HTML_H

const char PORTAL_HTML[] PROGMEM = "${escaped}";

#endif
`;

fs.writeFileSync(__dirname + '/portal_html.h', header);
console.log(`Generated portal_html.h (${html.length} chars HTML)`);
