const fs = require('node:fs');

// Match only the known UI fragments in the pinned source. Reject upstream drift.
module.exports = (file, replacements) => {
  const input = fs.readFileSync(file, 'utf8');
  let output = input;
  for (const [before, after] of replacements) {
    if (output.includes(after)) continue;
    if (!output.includes(before)) throw new Error(`Missing UI fragment in ${file}: ${before}`);
    output = output.replaceAll(before, () => after);
  }
  if (output !== input) fs.writeFileSync(file, output);
};

// Walk the patch, not the source. Desktop keys may themselves contain dots.
module.exports.validate = function validate(file, english, patch, prefix = '') {
  for (const [key, value] of Object.entries(patch)) {
    const source = english && Object.hasOwn(english, key) ? english[key] : undefined;
    const name = prefix + key;
    if (typeof value !== 'string') validate(file, source, value, `${name}.`);
    else if (typeof source !== 'string') throw new Error(`Missing English source string in ${file}: ${name}`);
  }
};
