'use strict';

const { MarkdownView, Notice, Plugin, PluginSettingTab, Setting, moment, normalizePath } = require('obsidian');

const DEFAULT_SETTINGS = {
  headings: ["Active Todo's", "Passive Todo's"],
  automatic: true,
};

// ---------------------------------------------------------------------------
// Text logic: no Obsidian calls below, so it can be tested directly.
// ---------------------------------------------------------------------------

const HEADING = /^ {0,3}#{1,6}[ \t]+(.*?)[ \t]*#*[ \t]*$/;
const LIST_ITEM = /^([ \t]*)(?:[-*+]|\d+[.)])(?:[ \t]+(.*))?$/;
const CHECKBOX = /^\[(.)\](?:[ \t]+(.*))?$/u;
const DIVIDER = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const FENCE = /^[ \t]*(?:(?:[-*+]|\d+[.)])[ \t]+)?(`{3,}|~{3,})/;
const DONE = new Set(['x', 'X', '-']); // "-" is the usual "cancelled" marker

const isBlank = (line) => line.trim() === '';

/** "Active Todo's", "active todos" and "Active Todos:" all match each other. */
const headingKey = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

const itemKey = (item) => item.text.replace(/\s+/g, ' ').trim();

function indentWidth(whitespace) {
  let width = 0;
  for (const ch of whitespace) width += ch === '\t' ? 4 - (width % 4) : 1;
  return width;
}

/** Marks lines inside code fences, so that their content is never parsed. */
function fencedLines(lines) {
  let open = null;
  return lines.map((line) => {
    const mark = FENCE.exec(line)?.[1];
    if (open) {
      if (mark && mark[0] === open[0] && mark.length >= open.length && line.trim() === mark) open = null;
      return true;
    }
    if (mark) open = mark;
    return false; // the opening line itself still counts as normal text
  });
}

/**
 * Finds a heading's own section: up to the next heading of any level or a
 * divider. `start` is the first line after the heading; `end` is exclusive.
 */
function findSection(lines, heading) {
  const fenced = fencedLines(lines);
  const wanted = headingKey(heading);
  const at = lines.findIndex((line, i) => {
    const match = !fenced[i] && HEADING.exec(line);
    return match && headingKey(match[1]) === wanted;
  });
  if (at === -1) return null;
  let end = at + 1;
  while (end < lines.length && (fenced[end] || !(HEADING.test(lines[end]) || DIVIDER.test(lines[end])))) end++;
  return { at, start: at + 1, end };
}

/** Parses list lines into a tree. Text outside any list item is ignored. */
function parseItems(lines) {
  const fenced = fencedLines(lines);
  const roots = [];
  let stack = [];
  let blanks = [];
  lines.forEach((line, i) => {
    if (isBlank(line) && !fenced[i]) {
      blanks.push(line);
      return;
    }
    const match = fenced[i] ? null : LIST_ITEM.exec(line);
    if (match) {
      const indent = indentWidth(match[1]);
      const box = CHECKBOX.exec(match[2] ?? '');
      const item = {
        indent,
        state: box ? box[1] : null, // null means a plain bullet
        text: (box ? box[2] : match[2]) ?? '',
        lines: [line],
        children: [],
      };
      while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop();
      (stack.length ? stack[stack.length - 1].children : roots).push(item);
      stack.push(item);
    } else if (stack.length) {
      // Extra text belonging to an item: a wrapped line, code or a paragraph.
      const unindented = !/^[ \t]/.test(line);
      if (blanks.length && unindented && !fenced[i]) {
        stack = []; // a separate paragraph ends the list
      } else {
        if (!unindented && !fenced[i]) {
          const indent = indentWidth(/^[ \t]*/.exec(line)[0]);
          while (stack.length > 1 && stack[stack.length - 1].indent >= indent) stack.pop();
        }
        const owner = stack[stack.length - 1];
        // Text that follows an item's children has to stay after them.
        const last = owner.children[owner.children.length - 1];
        if (last) owner.children.push({ indent: owner.indent + 1, state: null, text: '', extra: true, lines: [...blanks, line], children: [] });
        else owner.lines.push(...blanks, line);
      }
    }
    blanks = [];
  });
  return roots;
}

const isDone = (item) => item.state !== null && DONE.has(item.state);
const isOpen = (item) => item.state !== null && !DONE.has(item.state);

/** Drops completed checkboxes along with everything beneath them. */
function withoutDone(item) {
  return { ...item, children: item.children.filter((child) => !isDone(child)).map(withoutDone) };
}

const hasOpen = (item) => isOpen(item) || item.children.some(hasOpen);
const isEmpty = (item) => item.text.trim() === '' && item.lines.length === 1 && item.children.every(isEmpty);

/**
 * Top-level items to carry over: open checkboxes, plus plain bullets that group
 * open checkboxes. Empty checkboxes are skipped.
 */
function itemsToCarry(lines) {
  return parseItems(lines)
    .filter((item) => !isDone(item))
    .map(withoutDone)
    .filter((item) => hasOpen(item) && !isEmpty(item));
}

const render = (item) => [...item.lines, ...item.children.flatMap(render)];

/** True when the note has at least one of the configured headings. */
function hasSections(text, headings) {
  const lines = text.split(/\r?\n/);
  return headings.some((heading) => findSection(lines, heading));
}

/**
 * Returns today's text with open items from `previous` added to the matching
 * sections. Items whose text is already in that section today, checked or not,
 * are skipped, so running it twice changes nothing.
 */
function rollOver(previous, today, headings) {
  const from = previous.split(/\r?\n/);
  const eol = today.includes('\r\n') ? '\r\n' : '\n';
  const to = today.split(/\r?\n/);
  const missing = [];
  let count = 0;

  for (const heading of headings) {
    const source = findSection(from, heading);
    if (!source) continue;
    const items = itemsToCarry(from.slice(source.start, source.end));
    const target = findSection(to, heading);
    const present = new Set(target ? parseItems(to.slice(target.start, target.end)).map(itemKey) : []);
    const fresh = items.filter((item) => !present.has(itemKey(item)));
    if (!fresh.length) continue;
    count += fresh.length;
    const block = fresh.flatMap(render);

    if (!target) {
      missing.push(from[source.at], ...block, '');
      continue;
    }
    let at = target.end;
    while (at > target.start && isBlank(to[at - 1])) at--;
    // Keep a blank line between the list and the next heading or divider.
    if (at === target.end && at < to.length) block.push('');
    to.splice(at, 0, ...block);
  }

  if (missing.length) {
    // Today's note lacks the heading: add it at the top, after any properties.
    let at = 0;
    if (to[0] === '---') at = to.indexOf('---', 1) + 1;
    to.splice(at, 0, ...missing);
  }
  return { text: count ? to.join(eol) : today, count };
}

// ---------------------------------------------------------------------------
// Obsidian side
// ---------------------------------------------------------------------------

const SETTLE_MS = 1000; // lets the template and other plugins finish first
const JUST_CREATED_MS = 60 * 1000;

class SectionRollover extends Plugin {
  async onload() {
    this.settings = { ...DEFAULT_SETTINGS, ...(await this.loadData()) };
    this.addSettingTab(new RolloverSettings(this.app, this));
    this.addCommand({
      id: 'roll-over-now',
      name: "Roll over unchecked todos into today's note",
      callback: () => this.run(true),
    });

    // Obsidian reports every existing file as "created" while it loads, so
    // start listening only once the vault is ready.
    this.app.workspace.onLayoutReady(() => {
      this.registerEvent(this.app.vault.on('create', (file) => this.onCreate(file)));
      // Today's note may have been created during startup, before that.
      const today = this.todayFile();
      if (today && Date.now() - today.stat.ctime < JUST_CREATED_MS) this.onCreate(today);
    });
  }

  dailyNoteOptions() {
    const options = this.app.internalPlugins?.getPluginById('daily-notes')?.instance?.options ?? {};
    const folder = normalizePath(options.folder?.trim() || '/');
    return { format: options.format?.trim() || 'YYYY-MM-DD', prefix: folder === '/' ? '' : `${folder}/` };
  }

  todayPath() {
    const { format, prefix } = this.dailyNoteOptions();
    return normalizePath(`${prefix}${moment().format(format)}.md`);
  }

  todayFile() {
    return this.app.vault.getFileByPath(this.todayPath());
  }

  onCreate(file) {
    if (!this.settings.automatic || file.path !== this.todayPath()) return;
    const timer = window.setTimeout(() => this.run(false), SETTLE_MS);
    this.register(() => window.clearTimeout(timer));
  }

  /** Reads a note, including edits in an open editor that are not saved yet. */
  async read(file) {
    for (const leaf of this.app.workspace.getLeavesOfType('markdown')) {
      const { view } = leaf;
      if (view instanceof MarkdownView && view.file === file && view.getMode() === 'source') return view.editor.getValue();
    }
    return this.app.vault.read(file);
  }

  /** The latest daily note before today that has one of the headings. */
  async previousNote() {
    const { format, prefix } = this.dailyNoteOptions();
    const startOfToday = moment().startOf('day');
    const notes = this.app.vault
      .getMarkdownFiles()
      .filter((file) => file.path.startsWith(prefix))
      .map((file) => ({ file, date: moment(file.path.slice(prefix.length, -3), format, true) }))
      .filter(({ date }) => date.isValid() && date.isBefore(startOfToday))
      .sort((a, b) => b.date.valueOf() - a.date.valueOf());
    for (const { file } of notes) {
      const text = await this.read(file);
      if (hasSections(text, this.settings.headings)) return { file, text };
    }
    return null;
  }

  async run(manual) {
    try {
      const today = this.todayFile();
      if (!today) {
        if (manual) new Notice("Today's daily note doesn't exist yet.");
        return;
      }
      const previous = await this.previousNote();
      if (!previous) {
        if (manual) new Notice('No earlier daily note has your todo headings.');
        return;
      }
      let count = 0;
      await this.app.vault.process(today, (text) => {
        const result = rollOver(previous.text, text, this.settings.headings);
        count = result.count;
        return result.text;
      });
      if (count) new Notice(`Rolled over ${count} todo${count === 1 ? '' : 's'} from ${previous.file.basename}.`);
      else if (manual) new Notice(`Nothing new to roll over from ${previous.file.basename}.`);
    } catch (error) {
      console.error('Section Rollover failed', error);
      new Notice(`Todo rollover failed: ${error.message}`);
    }
  }
}

class RolloverSettings extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl, plugin } = this;
    containerEl.empty();
    new Setting(containerEl)
      .setName('Todo headings')
      .setDesc('One per line. Capitals, punctuation and heading level are ignored.')
      .addTextArea((area) =>
        area.setValue(plugin.settings.headings.join('\n')).onChange(async (value) => {
          plugin.settings.headings = value.split('\n').map((line) => line.replace(/^#+\s*/, '').trim()).filter(headingKey);
          await plugin.saveData(plugin.settings);
        })
      );
    new Setting(containerEl)
      .setName('Roll over automatically')
      .setDesc("Runs when today's daily note is created. The command works either way.")
      .addToggle((toggle) =>
        toggle.setValue(plugin.settings.automatic).onChange(async (value) => {
          plugin.settings.automatic = value;
          await plugin.saveData(plugin.settings);
        })
      );
  }
}

module.exports = SectionRollover;
module.exports.rollOver = rollOver;
module.exports.hasSections = hasSections;
