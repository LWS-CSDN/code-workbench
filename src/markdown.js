'use strict';

function appendInline(parent, text) {
  let start = 0;
  const ticks = /`+/g;
  let opening;
  while ((opening = ticks.exec(text))) {
    let closing;
    while ((closing = ticks.exec(text)) && closing[0].length !== opening[0].length) { /* Find the paired run. */ }
    if (!closing) {
      ticks.lastIndex = opening.index + opening[0].length;
      continue;
    }
    parent.append(text.slice(start, opening.index));
    const code = document.createElement('code');
    code.textContent = text.slice(opening.index + opening[0].length, closing.index);
    parent.append(code);
    start = ticks.lastIndex;
  }
  parent.append(text.slice(start));
}

function renderMarkdown(container, text) {
  const fragment = document.createDocumentFragment();
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const fence = /^ {0,3}(`{3,}(?=[^`]*$)|~{3,})(.*)$/;
  const heading = /^ {0,3}(#{1,6})\s+(.*)$/;
  const quote = /^ {0,3}> ?(.*)$/;
  const unordered = /^ {0,3}[-+*]\s+(.*)$/;
  const ordered = /^ {0,3}(\d{1,9})[.)]\s+(.*)$/;
  const startsBlock = line => !line.trim() || [fence, heading, quote, unordered, ordered].some(pattern => pattern.test(line));
  let index = 0;

  while (index < lines.length) {
    const line = lines[index++];
    if (!line.trim()) continue;

    const opening = fence.exec(line);
    if (opening) {
      const marker = opening[1];
      const closing = new RegExp(`^ {0,3}${marker[0]}{${marker.length},}\\s*$`);
      const contents = [];
      while (index < lines.length && !closing.test(lines[index])) contents.push(lines[index++]);
      if (index < lines.length) index++;
      const code = document.createElement('code');
      code.textContent = contents.join('\n');
      const pre = document.createElement('pre');
      pre.append(code);
      fragment.append(pre);
      continue;
    }

    const title = heading.exec(line);
    if (title) {
      const element = document.createElement(`h${title[1].length}`);
      appendInline(element, title[2].replace(/\s+#+\s*$/, ''));
      fragment.append(element);
      continue;
    }

    const quoted = quote.exec(line);
    if (quoted) {
      const contents = [quoted[1]];
      while (index < lines.length && quote.test(lines[index])) contents.push(quote.exec(lines[index++])[1]);
      const block = document.createElement('blockquote');
      appendInline(block, contents.join('\n'));
      fragment.append(block);
      continue;
    }

    const firstNumber = ordered.exec(line);
    const listPattern = firstNumber ? ordered : unordered;
    let item = listPattern.exec(line);
    if (item) {
      const list = document.createElement(firstNumber ? 'ol' : 'ul');
      if (firstNumber) list.start = Number(firstNumber[1]);
      do {
        const entry = document.createElement('li');
        appendInline(entry, item.at(-1));
        list.append(entry);
        item = listPattern.exec(lines[index] ?? '');
        if (item) index++;
      } while (item);
      fragment.append(list);
      continue;
    }

    const contents = [line];
    while (index < lines.length && !startsBlock(lines[index])) contents.push(lines[index++]);
    const paragraph = document.createElement('p');
    appendInline(paragraph, contents.join('\n'));
    fragment.append(paragraph);
  }

  container.replaceChildren(fragment);
}
