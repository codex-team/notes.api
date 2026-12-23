# Inheritance policy

A note takes access and settings from its parent notes.

## Access

Access propagates downward: a role recorded in a note applies to all notes inside it.

The role of a user in a note is the highest role recorded for him in this note or in any of its parent notes. There are two roles: read and write.

- A role received from the parent notes can be raised in a child note, but can not be reduced there.
- A role recorded in a note gives no access to its parent notes and to the notes next to it.
- A user without a role can read a note only while the note is public; user cannot write to it.

An invitation link adds the user to the team of the note with the read role. A higher role that he already has stays. The member keeps access to the note and its children after losing access to the parent notes.

## Settings parameters

For each parameter calculations are made in this order:

- if parameter in `note-settings` has is's own value, then this field does not inheritea this parameter from parent.
- if the parameter has the default value (Undefined, None, etc.), then its value is calculated as the value of the same parameter in the `note_settings` of the parent note.
- if parent note has this parameter, set to default, then algorithm checks this value in parent note of the parent note.
- if all parent notes of chosen note have their parameters set to *undefined*, then chosen note inherite *undefined* value.
