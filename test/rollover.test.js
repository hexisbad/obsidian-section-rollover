'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

// main.js only needs these names to exist; the text logic never uses them.
const load = Module._load;
Module._load = (name, ...rest) =>
  name === 'obsidian' ? { Plugin: class {}, PluginSettingTab: class {} } : load(name, ...rest);
const { rollOver, hasSections } = require('../main.js');

const HEADINGS = ["Active Todo's", "Passive Todo's"];
const TEMPLATE = "# Active Todo's\n\n## Passive Todo's\n\n\n---";
const roll = (previous, today = TEMPLATE) => rollOver(previous, today, HEADINGS);
/** Rolls a list under Active and returns just that section's lines. */
const active = (list) => {
  const { text } = roll(`# Active Todo's\n${list}`);
  return text.split("\n\n## Passive Todo's")[0].replace(/^# Active Todo's\n?/, '');
};

test('each list stays under its own heading, above the divider', () => {
  const previous = "# Active Todo's\n- [ ] A\n- [x] B\n\n## Passive Todo's\n- [ ] C\n\n---\n\n# Meetings\n- [ ] not a todo";
  assert.deepEqual(roll(previous), {
    text: "# Active Todo's\n- [ ] A\n\n## Passive Todo's\n- [ ] C\n\n\n---",
    count: 2,
  });
});

test('keeps nesting and notes, drops checked children', () => {
  assert.equal(
    active('- [ ] A\n\t- [x] done\n\t\t- note on done\n\t- note on A\n\t\t- deeper\n\t- [ ] open\n\t\t- note on open'),
    '- [ ] A\n\t- note on A\n\t\t- deeper\n\t- [ ] open\n\t\t- note on open'
  );
});

test('drops a checked parent with everything beneath it', () => {
  assert.equal(active('- [x] A\n\t- [ ] open child\n\t- note\n- [-] cancelled\n- [ ] B'), '- [ ] B');
});

test('a checked item under a note bullet is dropped too', () => {
  assert.equal(active('- [ ] A\n\t- note\n\t\t- [x] done\n\t\t- [ ] open'), '- [ ] A\n\t- note\n\t\t- [ ] open');
});

test('plain top-level bullets carry over only when they group open todos', () => {
  assert.equal(active('- loose note\n- Project\n\t- [ ] A\n\t- [x] B\n- Finished\n\t- [x] C'), '- Project\n\t- [ ] A');
});

test('other open states carry over, empty checkboxes do not', () => {
  assert.equal(active('- [/] started\n- [ ] \n- [ ]\n- '), '- [/] started');
});

test('handles spaces, other bullet styles and numbered lists', () => {
  assert.equal(active('* [ ] A\n  * [x] done\n  * note\n1. [ ] B\n   - [ ] C'), '* [ ] A\n  * note\n1. [ ] B\n   - [ ] C');
});

test('keeps wrapped text and code blocks with their item', () => {
  const list = '- [ ] A\n  wrapped\n  ```\n  # not a heading\n  - [x] not a todo\n  ```\n- [ ] B';
  assert.equal(active(list), list);
});

test("text after a checked child stays with the open parent", () => {
  assert.equal(active('- [ ] A\n\t- [x] done\n\n\tmore on A'), '- [ ] A\n\n\tmore on A');
});

test('running twice changes nothing, even after checking an item off', () => {
  const previous = "# Active Todo's\n- [ ] A\n- [ ] B";
  const once = roll(previous).text;
  assert.deepEqual(roll(previous, once), { text: once, count: 0 });
  const checked = once.replace('- [ ] A', '- [x] A');
  assert.deepEqual(roll(previous, checked), { text: checked, count: 0 });
});

test('adds after items that are already there', () => {
  const { text } = roll("# Active Todo's\n- [ ] A", "# Active Todo's\n- [ ] New\n## Passive Todo's");
  assert.equal(text, "# Active Todo's\n- [ ] New\n- [ ] A\n\n## Passive Todo's");
});

test('a missing heading is added after the properties', () => {
  const { text } = roll("# Active Todo's\n- [ ] A", '---\ntag: x\n---\n# Meetings\n- 09:00');
  assert.equal(text, "---\ntag: x\n---\n# Active Todo's\n- [ ] A\n\n# Meetings\n- 09:00");
});

test('heading match ignores punctuation, case and level', () => {
  assert.equal(roll('### active todos:\n- [ ] A').count, 1);
  assert.equal(hasSections('# Active Todos', HEADINGS), true);
  assert.equal(hasSections('# Inactive Todos', HEADINGS), false);
});

test('keeps Windows line endings', () => {
  const { text } = roll("# Active Todo's\r\n- [ ] A\r\n", "# Active Todo's\r\n\r\n# Next");
  assert.equal(text, "# Active Todo's\r\n- [ ] A\r\n\r\n# Next");
});
