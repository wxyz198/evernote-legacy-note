// Lightweight Markdown renderer with safe inline HTML color/style support
(function (global) {
  function escapeHtml(str) {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // Allow safe inline formatting tags like <span style="color:...; background-color:...">, <mark>, <u>, <br>, <b>, <i>, <s>
  function sanitizeStyle(styleStr) {
    const allowed = [];
    const parts = String(styleStr || '').split(';');
    for (const part of parts) {
      const idx = part.indexOf(':');
      if (idx === -1) continue;
      const prop = part.slice(0, idx).trim().toLowerCase();
      const val = part.slice(idx + 1).trim();
      if (
        (prop === 'color' || prop === 'background-color' || prop === 'font-size' || prop === 'font-weight') &&
        /^[#a-zA-Z0-9(),.\s%-]+$/.test(val)
      ) {
        allowed.push(`${prop}: ${val}`);
      }
    }
    return allowed.join('; ');
  }

  function formatInline(text) {
    const tokens = [];
    const putToken = (html) => {
      const key = `\u0000TOK${tokens.length}\u0000`;
      tokens.push(html);
      return key;
    };

    // Preserve inline code first
    let s = text.replace(/`([^`]+)`/g, (_, code) => {
      return putToken(`<code>${escapeHtml(code)}</code>`);
    });

    // Preserve safe <span style="...">...</span> (supports nested inline markdown inside)
    s = s.replace(/<span\s+style=["']([^"']+)["']\s*>([\s\S]*?)<\/span>/gi, (_, style, inner) => {
      const safe = sanitizeStyle(style);
      const renderedInner = formatInline(inner);
      return putToken(safe ? `<span style="${safe}">${renderedInner}</span>` : renderedInner);
    });

    // Preserve safe <mark>, <u>, <br>
    s = s.replace(/<mark(?:\s+style=["']([^"']+)["'])?\s*>([\s\S]*?)<\/mark>/gi, (_, style, inner) => {
      const safe = style ? sanitizeStyle(style) : '';
      const renderedInner = formatInline(inner);
      return putToken(safe ? `<mark style="${safe}">${renderedInner}</mark>` : `<mark>${renderedInner}</mark>`);
    });
    s = s.replace(/<u>([\s\S]*?)<\/u>/gi, (_, inner) => putToken(`<u>${formatInline(inner)}</u>`));
    s = s.replace(/<br\s*\/?>/gi, () => putToken('<br>'));

    // Escape remaining raw HTML
    s = escapeHtml(s);

    // Images ![alt](url)
    s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, url) => {
      return `<img src="${url}" alt="${alt}" style="max-width:100%;">`;
    });

    // Links [text](url)
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, url) => {
      return `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`;
    });

    // Bold, Italic, Strikethrough
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/__([^_]+)__/g, '<strong>$1</strong>');
    s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>');
    s = s.replace(/\*([^*\n]+)\*/g, '<em>$1</em>');
    s = s.replace(/(^|\s)_([^_\n]+)_(?=\s|$|[.,!?;:])/g, '$1<em>$2</em>');

    // Restore tokens
    s = s.replace(/\u0000TOK(\d+)\u0000/g, (_, idx) => tokens[Number(idx)]);
    return s;
  }

  function renderMarkdown(md) {
    if (!md) return '';
    const lines = String(md).replace(/\r\n/g, '\n').split('\n');
    const out = [];
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];

      // Fenced code block
      const fenceMatch = line.match(/^```(\w*)\s*$/);
      if (fenceMatch) {
        const lang = fenceMatch[1] || '';
        const codeLines = [];
        i++;
        while (i < lines.length && !/^```\s*$/.test(lines[i])) {
          codeLines.push(lines[i]);
          i++;
        }
        i++; // skip closing fence
        out.push(`<pre><code class="lang-${escapeHtml(lang)}">${escapeHtml(codeLines.join('\n'))}</code></pre>`);
        continue;
      }

      // Blank line
      if (/^\s*$/.test(line)) {
        i++;
        continue;
      }

      // Horizontal rule
      if (/^(\*{3,}|-{3,}|_{3,})\s*$/.test(line)) {
        out.push('<hr>');
        i++;
        continue;
      }

      // Heading
      const headingMatch = line.match(/^(#{1,6})\s+(.*)$/);
      if (headingMatch) {
        const level = headingMatch[1].length;
        out.push(`<h${level}>${formatInline(headingMatch[2])}</h${level}>`);
        i++;
        continue;
      }

      // Blockquote
      if (/^>\s?/.test(line)) {
        const quoteLines = [];
        while (i < lines.length && /^>\s?/.test(lines[i])) {
          quoteLines.push(lines[i].replace(/^>\s?/, ''));
          i++;
        }
        out.push(`<blockquote>${quoteLines.map((l) => formatInline(l)).join('<br>')}</blockquote>`);
        continue;
      }

      // Table
      if (
        line.includes('|') &&
        i + 1 < lines.length &&
        /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])
      ) {
        const parseRow = (row) =>
          row
            .trim()
            .replace(/^\|/, '')
            .replace(/\|$/, '')
            .split('|')
            .map((c) => c.trim());
        const headers = parseRow(line);
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].includes('|') && !/^\s*$/.test(lines[i])) {
          rows.push(parseRow(lines[i]));
          i++;
        }
        let html = '<table><thead><tr>';
        for (const h of headers) html += `<th>${formatInline(h)}</th>`;
        html += '</tr></thead><tbody>';
        for (const r of rows) {
          html += '<tr>';
          for (let c = 0; c < headers.length; c++) {
            html += `<td>${formatInline(r[c] || '')}</td>`;
          }
          html += '</tr>';
        }
        html += '</tbody></table>';
        out.push(html);
        continue;
      }

      // Unordered / Task list
      if (/^\s*[-*+]\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
          let itemText = lines[i].replace(/^\s*[-*+]\s+/, '');
          const taskMatch = itemText.match(/^\[( |x|X)\]\s+(.*)$/);
          if (taskMatch) {
            const checked = taskMatch[1].toLowerCase() === 'x' ? 'checked' : '';
            items.push(`<li style="list-style:none;margin-left:-16px;"><input type="checkbox" ${checked}> ${formatInline(taskMatch[2])}</li>`);
          } else {
            items.push(`<li>${formatInline(itemText)}</li>`);
          }
          i++;
        }
        out.push(`<ul>${items.join('')}</ul>`);
        continue;
      }

      // Ordered list
      if (/^\s*\d+\.\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
          const itemText = lines[i].replace(/^\s*\d+\.\s+/, '');
          items.push(`<li>${formatInline(itemText)}</li>`);
          i++;
        }
        out.push(`<ol>${items.join('')}</ol>`);
        continue;
      }

      // Paragraph
      const paraLines = [];
      while (
        i < lines.length &&
        !/^\s*$/.test(lines[i]) &&
        !/^(#{1,6}\s+|```|>\s?|\s*[-*+]\s+|\s*\d+\.\s+|(\*{3,}|-{3,}|_{3,})\s*$)/.test(lines[i])
      ) {
        paraLines.push(lines[i]);
        i++;
      }
      out.push(`<p>${paraLines.map((l) => formatInline(l)).join('<br>')}</p>`);
    }

    return out.join('\n');
  }

  function rgbToHex(color) {
    if (!color) return '';
    const trimmed = String(color).trim();
    if (trimmed.startsWith('#')) return trimmed;
    const m = trimmed.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
    if (!m) return trimmed;
    const hex = [m[1], m[2], m[3]]
      .map((v) => Math.max(0, Math.min(255, Number(v))).toString(16).padStart(2, '0'))
      .join('');
    return `#${hex}`;
  }

  function serializeInline(node) {
    if (node.nodeType === Node.TEXT_NODE) {
      return node.nodeValue.replace(/\u00a0/g, ' ');
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return '';

    const tag = node.tagName.toUpperCase();
    if (tag === 'BR') return '\n';
    if (tag === 'INPUT' && node.type === 'checkbox') return '';

    if (tag === 'CODE') {
      const code = node.textContent || '';
      return '`' + code + '`';
    }
    if (tag === 'IMG') {
      const alt = node.getAttribute('alt') || '';
      const src = node.getAttribute('src') || '';
      return `![${alt}](${src})`;
    }

    const inner = Array.from(node.childNodes).map(serializeInline).join('');
    if (!inner && tag !== 'A') return '';

    switch (tag) {
      case 'STRONG':
      case 'B':
        return `**${inner}**`;
      case 'EM':
      case 'I':
        return `*${inner}*`;
      case 'DEL':
      case 'S':
      case 'STRIKE':
        return `~~${inner}~~`;
      case 'U':
        return `<u>${inner}</u>`;
      case 'MARK':
        return `<mark>${inner}</mark>`;
      case 'A': {
        const href = node.getAttribute('href') || '';
        return href ? `[${inner || href}](${href})` : inner;
      }
      case 'FONT': {
        const col = rgbToHex(node.getAttribute('color') || '');
        return col ? `<span style="color: ${col};">${inner}</span>` : inner;
      }
      case 'SPAN': {
        const styles = [];
        if (node.style && node.style.color) {
          const hex = rgbToHex(node.style.color);
          if (hex && hex !== '#222222') styles.push(`color: ${hex}`);
        }
        if (node.style && node.style.backgroundColor && node.style.backgroundColor !== 'transparent' && node.style.backgroundColor !== 'rgba(0, 0, 0, 0)') {
          const hex = rgbToHex(node.style.backgroundColor);
          if (hex) styles.push(`background-color: ${hex}`);
        }
        return styles.length > 0 ? `<span style="${styles.join('; ')};">${inner}</span>` : inner;
      }
      default:
        return inner;
    }
  }

  function serializeBlock(node) {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.nodeValue.replace(/\u00a0/g, ' ').trim();
      return text;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return '';

    const tag = node.tagName.toUpperCase();

    if (/^H[1-6]$/.test(tag)) {
      const level = Number(tag[1]);
      const text = Array.from(node.childNodes).map(serializeInline).join('').trim();
      return text ? `${'#'.repeat(level)} ${text}` : '';
    }

    if (tag === 'HR') return '---';

    if (tag === 'PRE') {
      const codeEl = node.querySelector('code');
      let lang = '';
      if (codeEl && codeEl.className) {
        const m = codeEl.className.match(/lang-([^\s]+)/);
        if (m) lang = m[1];
      }
      const codeText = (codeEl ? codeEl.textContent : node.textContent) || '';
      return '```' + lang + '\n' + codeText.replace(/\n$/, '') + '\n```';
    }

    if (tag === 'BLOCKQUOTE') {
      const content = Array.from(node.childNodes).map(serializeInline).join('').trim();
      return content
        .split('\n')
        .map((line) => `> ${line}`)
        .join('\n');
    }

    if (tag === 'UL' || tag === 'OL') {
      const lines = [];
      let index = 1;
      for (const li of Array.from(node.children)) {
        if (li.tagName.toUpperCase() !== 'LI') continue;
        const cb = li.querySelector('input[type="checkbox"]');
        const text = Array.from(li.childNodes).map(serializeInline).join('').trim();
        if (cb) {
          lines.push(`- [${cb.checked ? 'x' : ' '}] ${text}`);
        } else if (tag === 'OL') {
          lines.push(`${index++}. ${text}`);
        } else {
          lines.push(`- ${text}`);
        }
      }
      return lines.join('\n');
    }

    if (tag === 'TABLE') {
      const rows = Array.from(node.querySelectorAll('tr')).map((tr) =>
        Array.from(tr.children).map((cell) =>
          Array.from(cell.childNodes).map(serializeInline).join('').trim().replace(/\|/g, '\\|')
        )
      );
      if (rows.length === 0) return '';
      const cols = rows[0].length;
      const lines = [];
      lines.push('| ' + rows[0].join(' | ') + ' |');
      lines.push('| ' + Array(cols).fill('---').join(' | ') + ' |');
      for (let r = 1; r < rows.length; r++) {
        const padded = Array.from({ length: cols }, (_, c) => rows[r][c] || '');
        lines.push('| ' + padded.join(' | ') + ' |');
      }
      return lines.join('\n');
    }

    if (tag === 'P' || tag === 'DIV') {
      // Check if it contains nested block children
      const hasBlockChild = Array.from(node.children).some((c) =>
        ['P', 'DIV', 'UL', 'OL', 'PRE', 'BLOCKQUOTE', 'TABLE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HR'].includes(c.tagName.toUpperCase())
      );
      if (hasBlockChild) {
        return Array.from(node.childNodes).map(serializeBlock).filter(Boolean).join('\n\n');
      }
      const text = Array.from(node.childNodes).map(serializeInline).join('');
      return text.replace(/\n+$/, '').trim();
    }

    return serializeInline(node).trim();
  }

  function domToMarkdown(rootEl) {
    if (!rootEl) return '';
    const blocks = [];
    let inlineBuf = [];

    const flushInline = () => {
      if (inlineBuf.length === 0) return;
      const joined = inlineBuf.join('').trim();
      if (joined) blocks.push(joined);
      inlineBuf = [];
    };

    const BLOCK_TAGS = new Set([
      'P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
      'UL', 'OL', 'PRE', 'BLOCKQUOTE', 'TABLE', 'HR'
    ]);

    for (const child of Array.from(rootEl.childNodes)) {
      if (child.nodeType === Node.ELEMENT_NODE && BLOCK_TAGS.has(child.tagName.toUpperCase())) {
        flushInline();
        const b = serializeBlock(child);
        if (b) blocks.push(b);
      } else {
        const inl = serializeInline(child);
        if (inl) inlineBuf.push(inl);
      }
    }
    flushInline();

    return blocks.join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  global.renderMarkdown = renderMarkdown;
  global.domToMarkdown = domToMarkdown;
})(window);
