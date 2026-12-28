# Jot

Jot is a small Markdown notebook for Urbit. Open it and start typing.
The first line becomes the title, and Jot saves the note on your ship as you write.
Keep it private, download a Markdown file, or share it in a Tlon group notebook.

<p>
  <img src="docs/editor.png" width="315" alt="Jot editor with live Markdown headings and a packing checklist" />
  <img src="docs/swipe.png" width="315" alt="Jot note list with the Share and Delete actions revealed on a phone" />
</p>

## Install

Install Jot from `~nolset` in Dojo.

```hoon
|install ~nolset %jot
```

Open **Jot** from your launcher or visit `/apps/jot` while signed in to
your ship. Private notes work on their own. Tlon adds shared notebooks,
and [Starscape](https://github.com/GlueWear/starscape) adds a quick-entry card.

## Write a note

- Press **+** for a new note, ready to type. Open a note to read it, then
  click or tap where you want to type. On a phone the keyboard waits for
  that tap. Search matches titles and note text.
- Type Markdown to see headings, emphasis, links, lists, quotes and code in
  place. Move the cursor into formatted text to edit the markup.
- Type `- [ ] Pack a camera` to create a task. Checking it changes the
  saved Markdown to `- [x] Pack a camera`.
- Use **Undo** or **⌘Z** / **Ctrl+Z** during an editing session.
- On a phone, swipe left on a note for **Share** and **Delete**. Swipe
  right to close the actions. Jot asks before deleting a note.
- Resize the Jot window to switch between the desktop layout, mobile
  layout and quick entry. An open note stays in the editor. Shrinking
  the notes list to quick entry starts a blank draft.
- On a 2×2 or 3×2 Starscape card, click **Title** or **Start writing…**
  to begin. Return moves from the title to the body. Leave the title
  blank and the notes list uses the first line of text. Jot autosaves
  both fields as one Markdown note.
- Starting at 2×3, cards list your notes, newest first. Scroll the list
  or an open note with the wheel, or a finger on a phone. Search checks
  every note. Press **+** in the list or editor to start another note.

## Share or export

Choose **Share → Export .md** to download the original Markdown, including
the title and line breaks. Export works for private and shared notes.

To share a private note, choose **Share**, pick a Tlon notebook where
you are an owner or editor, and confirm with **Share note**. Jot creates
the note in the root of that notebook.

**Everyone who can read the notebook can see the note and future edits.**
Changes made in Tlon appear in Jot, and changes made in Jot go back to
the notebook. **Delete everywhere** permanently deletes a shared note
from Jot and the Tlon notebook for everyone. Deleting it in Tlon
also removes it from Jot on sync. If Jot can’t confirm deletion or
you have unsaved edits, it keeps the entry for recovery.

## How it works

The [Gall agent](app/jot.hoon) stores private notes and references to
shared notes. It serves the [web app](web/) through the ship's authenticated
session. A version token guards private writes, and the browser keeps
unsaved edits in session storage. If a shared edit conflicts, you can keep
your draft as a private copy.

Sharing uses the existing Tlon Groups and Notes APIs. No changes to
`%groups`, `%notes` or Starscape are required.

## Run from source

Jot targets `[%zuse 408]`. The repository root contains the desk.
The browser loads JavaScript and CSS directly from it.

1. Create and mount a desk on a development ship in Dojo.

   ```hoon
   |new-desk %jot
   |mount %jot
   ```

2. In a terminal, copy the runtime files into that mount. Replace the
   example path with the absolute path to your mounted desk.

   ```sh
   git clone https://github.com/GlueWear/jot.git
   cd jot
   ./install-dev /path/to/pier/jot
   ```

3. Commit the desk in Dojo and install it from your own ship.

   ```hoon
   |commit %jot
   |install our %jot
   ```

For later edits, run `./install-dev` with the same path and then
`|commit %jot`. The helper leaves other files in the mount alone.

## Test

With Node.js and Google Chrome installed, run the browser suite from the
repository root.

```sh
npm install --no-save --package-lock=false playwright-core@1.63.0
node tests/jot.cjs
```

The tests use sample notes and intercept network requests locally. They
exercise autosave, Markdown editing, mobile gestures, Starscape integration,
export and two-way notebook sync without connecting to a ship.

## License

[MIT](LICENSE) © 2026 GlueWear. See [third-party notices](THIRD-PARTY-NOTICES.md)
for the included Urbit and Marked components.
