# Section Rollover

An Obsidian plugin that carries unchecked todos from your last daily note into today's, keeping each one under its own heading.

## What it does

When today's daily note is created, it looks at the latest earlier daily note that has one of your todo headings. For each heading:

- Unchecked items are copied over with their nesting and note bullets.
- Checked (`[x]`) and cancelled (`[-]`) items are left behind, along with everything beneath them, including unchecked children.
- A plain top-level bullet is copied only if it groups unchecked items.
- Items already under that heading today, checked or not, are skipped. Items are matched by their text.

A section ends at the next heading or `---` divider, so the rest of the note is never touched. The earlier note is never changed.

For example, this:

```markdown
# Active Todo's
- [ ] Task A
	- [x] Finished step
	- Note about A
- [x] Task B
	- [ ] Leftover step
```

becomes:

```markdown
# Active Todo's
- [ ] Task A
	- Note about A
```

You can also run it with the command **Roll over unchecked todos into today's note**.

## Settings

- **Todo headings**: one per line. Capitals, punctuation and heading level are ignored.
- **Roll over automatically**: turn off to use only the command.

It reads the folder and date format from the core Daily notes plugin.

## Install

Copy `main.js` and `manifest.json` to `<vault>/.obsidian/plugins/section-rollover/`, then enable the plugin under **Settings → Community plugins**.

## Development

`main.js` is plain JavaScript with no build step. Run the tests with `npm test`.
