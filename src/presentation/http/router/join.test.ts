import { describe, test, expect } from 'vitest';
import { MemberRole } from '@domain/entities/team.js';
import type { Note } from '@domain/entities/note.js';
import type User from '@domain/entities/user.js';
import type { RequestParams, Response } from '@presentation/api.interface.js';

/**
 * Notes and users created by createNoteWithTeamAndChildNote
 */
interface NoteWithTeamAndChildNote {
  /**
   * Note with its own team
   */
  parentNote: Note;

  /**
   * Note inside the parent note with the default team, which contains only the creator
   */
  childNote: Note;

  /**
   * Creator of the parent note
   */
  parentOwner: User;

  /**
   * Creator of the child note
   */
  childCreator: User;

  /**
   * Member of the parent note team with the write role
   */
  writeMember: User;

  /**
   * Member of the parent note team with the read role
   */
  readMember: User;

  /**
   * Invitation hash of the child note
   */
  childInvitationHash: string;
}

/**
 * Creates the parent note with its own team and the child note with the default team inside it
 *
 * Restarts database data before creation
 */
async function createNoteWithTeamAndChildNote(): Promise<NoteWithTeamAndChildNote> {
  await global.db.truncateTables();

  const parentOwner = await global.db.insertUser();
  const childCreator = await global.db.insertUser();
  const writeMember = await global.db.insertUser();
  const readMember = await global.db.insertUser();

  const childInvitationHash = 'Kzh2hy4igf';

  const parentNote = await global.db.insertNote({
    creatorId: parentOwner.id,
  });

  await global.db.insertNoteSetting({
    noteId: parentNote.id,
    isPublic: false,
  });

  await global.db.insertNoteTeam({
    noteId: parentNote.id,
    userId: childCreator.id,
    role: MemberRole.Write,
  });

  await global.db.insertNoteTeam({
    noteId: parentNote.id,
    userId: writeMember.id,
    role: MemberRole.Write,
  });

  await global.db.insertNoteTeam({
    noteId: parentNote.id,
    userId: readMember.id,
    role: MemberRole.Read,
  });

  const childNote = await global.db.insertNote({
    creatorId: childCreator.id,
  });

  await global.db.insertNoteSetting({
    noteId: childNote.id,
    isPublic: false,
    invitationHash: childInvitationHash,
  });

  await global.db.insertNoteRelation({
    noteId: childNote.id,
    parentId: parentNote.id,
  });

  return {
    parentNote,
    childNote,
    parentOwner,
    childCreator,
    writeMember,
    readMember,
    childInvitationHash,
  };
}

/**
 * Sends request to the API on behalf of the user
 * @param userId - id of the user who sends the request
 * @param method - HTTP method of the request
 * @param url - API route, for example, /join/Hzh2hy4igf
 * @param body - data sent in the request, for example, { userId: 1 }
 */
async function requestAsUser(userId: User['id'], method: RequestParams['method'], url: string, body?: object): Promise<Response | undefined> {
  return await global.api?.fakeRequest({
    method,
    headers: {
      authorization: `Bearer ${global.auth(userId)}`,
    },
    url,
    body,
  });
}

/**
 * Gets the note by its public id on behalf of the user
 * @param userId - id of the user who sends the request
 * @param note - note to request
 */
async function getNoteAsUser(userId: User['id'], note: Note): Promise<Response | undefined> {
  return await requestAsUser(userId, 'GET', `/note/${note.publicId}`);
}

describe('Join API', () => {
  describe('POST /join/:hash', () => {
    test('Returns 200 and teamMember when user is already in the team', async () => {
      const invitationHash = 'Hzh2hy4igf';

      /**
       * Truncate all tables, which are needed
       * Restart autoincrement sequences for data to start with id 1
       *
       * TODO get rid of restarting database data in tests (move to beforeEach)
       */
      await global.db.truncateTables();

      /** create test user */
      const user = await global.db.insertUser();

      /** create test note for created user */
      const note = await global.db.insertNote({
        creatorId: user.id,
      });

      /** create test note-settings for created note */
      await global.db.insertNoteSetting({
        noteId: note.id,
        isPublic: true,
        invitationHash,
      });

      const accessToken = global.auth(user.id);

      /** add same user to the same note team */
      const response = await global.api?.fakeRequest({
        method: 'POST',
        headers: {
          authorization: `Bearer ${accessToken}`,
        },
        url: `/join/${invitationHash}`,
      });

      expect(response?.statusCode).toBe(200);

      expect(response?.json()).toMatchObject({
        userId: user.id,
        noteId: note.publicId,
        role: 1,
      });
    });
    test('Returns 406 when invitation hash is not valid', async () => {
      const hash = 'Jih23y4igf';
      const userId = 4;
      const accessToken = global.auth(userId);

      const response = await global.api?.fakeRequest({
        method: 'POST',
        headers: {
          authorization: `Bearer ${accessToken}`,
        },
        url: `/join/${hash}`,
      });

      expect(response?.statusCode).toBe(406);

      expect(response?.json()).toStrictEqual({
        message: `Wrong invitation`,
      });
    });

    test('Returns 200 when user is added to the team', async () => {
      const invitationHash = 'Hzh2hy4igf';

      /**
       * truncate all tables, which are needed
       * restart autoincrement sequences for data to start with id 1
       *
       * TODO get rid of restarting database data in tests (move to beforeEach)
       */
      await global.db.truncateTables();

      /** create test user */
      const creator = await global.db.insertUser();

      const randomGuy = await global.db.insertUser();

      /** create test note for created user */
      const note = await global.db.insertNote({
        creatorId: creator.id,
      });

      /** create test note-settings for created note */
      await global.db.insertNoteSetting({
        noteId: note.id,
        isPublic: true,
        invitationHash,
      });

      const accessToken = global.auth(randomGuy.id);

      const response = await global.api?.fakeRequest({
        method: 'POST',
        headers: {
          authorization: `Bearer ${accessToken}`,
        },
        url: `/join/${invitationHash}`,
      });

      expect(response?.statusCode).toBe(200);

      expect(response?.json()).toMatchObject({
        userId: randomGuy.id,
        noteId: note.publicId,
        role: 0,
      });
    });

    test('Keeps access of the parent note team members when a user joins the child note', async () => {
      const { childNote, writeMember, readMember, childInvitationHash } = await createNoteWithTeamAndChildNote();

      const invitedUser = await global.db.insertUser();

      const joinResponse = await requestAsUser(invitedUser.id, 'POST', `/join/${childInvitationHash}`);

      expect(joinResponse?.statusCode).toBe(200);

      const writeMemberResponse = await getNoteAsUser(writeMember.id, childNote);

      expect(writeMemberResponse?.statusCode).toBe(200);
      expect(writeMemberResponse?.json()).toMatchObject({
        accessRights: {
          canEdit: true,
        },
      });

      const readMemberResponse = await getNoteAsUser(readMember.id, childNote);

      expect(readMemberResponse?.statusCode).toBe(200);
      expect(readMemberResponse?.json()).toMatchObject({
        accessRights: {
          canEdit: false,
        },
      });
    });

    test('Gives the invited user access only to the child note', async () => {
      const { parentNote, childNote, childCreator, childInvitationHash } = await createNoteWithTeamAndChildNote();

      const siblingNote = await global.db.insertNote({
        creatorId: childCreator.id,
      });

      await global.db.insertNoteSetting({
        noteId: siblingNote.id,
        isPublic: false,
      });

      await global.db.insertNoteRelation({
        noteId: siblingNote.id,
        parentId: parentNote.id,
      });

      const invitedUser = await global.db.insertUser();

      const joinResponse = await requestAsUser(invitedUser.id, 'POST', `/join/${childInvitationHash}`);

      expect(joinResponse?.statusCode).toBe(200);

      const childNoteResponse = await getNoteAsUser(invitedUser.id, childNote);

      expect(childNoteResponse?.statusCode).toBe(200);
      expect(childNoteResponse?.json()).toMatchObject({
        accessRights: {
          canEdit: false,
        },
      });

      const parentNoteResponse = await getNoteAsUser(invitedUser.id, parentNote);
      const siblingNoteResponse = await getNoteAsUser(invitedUser.id, siblingNote);

      expect(parentNoteResponse?.statusCode).toBe(403);
      expect(siblingNoteResponse?.statusCode).toBe(403);
    });

    test('Adds the user with access from the parent note to the child note with the read role', async () => {
      const { childNote, childCreator, writeMember, childInvitationHash } = await createNoteWithTeamAndChildNote();

      const joinResponse = await requestAsUser(writeMember.id, 'POST', `/join/${childInvitationHash}`);

      expect(joinResponse?.statusCode).toBe(200);
      expect(joinResponse?.json()).toMatchObject({
        userId: writeMember.id,
        noteId: childNote.publicId,
        role: MemberRole.Write,
      });

      const settingsResponse = await requestAsUser(childCreator.id, 'GET', `/note-settings/${childNote.publicId}`);

      expect(settingsResponse?.json().team).toMatchObject([
        {
          role: MemberRole.Write,
          user: {
            id: childCreator.id,
          },
        },
        {
          role: MemberRole.Read,
          user: {
            id: writeMember.id,
          },
        },
      ]);
    });

    test('Keeps access of the invited user to the child note after removing him from the parent note team', async () => {
      const { parentNote, childNote, parentOwner, writeMember, childInvitationHash } = await createNoteWithTeamAndChildNote();

      const joinResponse = await requestAsUser(writeMember.id, 'POST', `/join/${childInvitationHash}`);

      expect(joinResponse?.statusCode).toBe(200);

      const removeResponse = await requestAsUser(parentOwner.id, 'DELETE', `/note-settings/${parentNote.publicId}/team`, {
        userId: writeMember.id,
      });

      expect(removeResponse?.statusCode).toBe(200);

      const childNoteResponse = await getNoteAsUser(writeMember.id, childNote);

      expect(childNoteResponse?.statusCode).toBe(200);
      expect(childNoteResponse?.json()).toMatchObject({
        accessRights: {
          canEdit: false,
        },
      });

      const parentNoteResponse = await getNoteAsUser(writeMember.id, parentNote);

      expect(parentNoteResponse?.statusCode).toBe(403);
    });
  });
});
