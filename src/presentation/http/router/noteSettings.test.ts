import { describe, test, expect, beforeEach } from 'vitest';
import { MemberRole } from '@domain/entities/team.js';

describe('NoteSettings API', () => {
  beforeEach(async () => {
    /**
     * truncate all tables, which are needed
     * restart autoincrement sequences for data to start with id 1
     *
     * TODO get rid of restarting database data in tests (move to beforeEach)
     */
    await global.db.truncateTables();
  });
  describe('GET /note-settings/:notePublicId ', () => {
    test.each([
      /** Returns 401 when the user is not authorized */
      {
        role: null,
        isAuthorized: false,
        expectedStatusCode: 401,
        expectedMessage: 'You must be authenticated to access this resource',
      },

      /** Returns 200 if user is a team member with a Write role */
      {
        role: MemberRole.Write,
        isAuthorized: true,
        expectedStatusCode: 200,
      },

      /** Returns 403 when user is a team member with a Read role */
      {
        role: MemberRole.Read,
        isAuthorized: true,
        expectedStatusCode: 403,
        expectedMessage: 'Permission denied',
      },

      /** Returns 403 when user is not in the team */
      {
        role: null,
        isAuthorized: true,
        expectedStatusCode: 403,
        expectedMessage: 'Permission denied',
      },
    ])
    ('Get note settings and team by public id', async ({ role, isAuthorized, expectedStatusCode, expectedMessage }) => {
      /** Create test user - creator of a note */
      const creator = await global.db.insertUser();

      /** Create test user */
      const user = await global.db.insertUser();

      /** Create test note */
      const note = await global.db.insertNote({
        creatorId: creator.id,
      });

      /** Create test note settings */
      const noteSettings = await global.db.insertNoteSetting({
        noteId: note.id,
        isPublic: false,
      });

      /** Create test team */
      if (role !== null) {
        await global.db.insertNoteTeam({
          noteId: note.id,
          userId: user.id,
          role: role,
        });
      }

      /** If user is not authorized, the access token is empty */
      let accessToken = '';

      if (isAuthorized) {
        accessToken = global.auth(user.id);
      }

      const response = await global.api?.fakeRequest({
        method: 'GET',
        headers: {
          authorization: `Bearer ${accessToken}`,
        },
        url: `/note-settings/${note.publicId}`,
      });

      expect(response?.statusCode).toBe(expectedStatusCode);

      if (expectedStatusCode === 200) {
        expect(response?.json()).toMatchObject(
          {
            isPublic: false,
            invitationHash: noteSettings.invitationHash,
            sidebarPosition: 'content',
            team:
              [
                {
                  role: MemberRole.Write,
                  user: {
                    id: creator.id,
                  },
                },

                {
                  role: role,
                  user: {
                    id: user.id,
                  },
                },
              ],
          }
        );
      } else {
        expect(response?.json()).toStrictEqual(
          {
            message: expectedMessage,
          });
      }
    });

    test.each([
      /** Returns note settings with 200 status if user is in the root note team with the write role */
      {
        roleInRootTeam: MemberRole.Write,
        intermidiateTeamDefined: false,
        expectedStatusCode: 200,
      },
      /** Returns note settings with 200 status if user is in the root note team with the write role and is not in the intermediate note team */
      {
        roleInRootTeam: MemberRole.Write,
        intermidiateTeamDefined: true,
        roleInIntermidiateTeam: null,
        expectedStatusCode: 200,
      },
      /** Returns 403 and 'Permission denied' message if user is in the root note team with the read role */
      {
        roleInRootTeam: MemberRole.Read,
        intermidiateTeamDefined: false,
        expectedMessage: 'Permission denied',
        expectedStatusCode: 403,
      },
      /** Returns 403 and 'Permission denied' message if user is in the root note team with the read role and is not in the intermediate note team */
      {
        roleInRootTeam: MemberRole.Read,
        intermidiateTeamDefined: true,
        roleInIntermidiateTeam: null,
        expectedMessage: 'Permission denied',
        expectedStatusCode: 403,
      },
      /** Returns 403 and 'Permission denied' message if user is not in the team of the note or of the root note */
      {
        roleInRootTeam: null,
        intermidiateTeamDefined: false,
        expectedMessage: 'Permission denied',
        expectedStatusCode: 403,
      },
      /** Returns 403 and 'Permission denied' message if user is not in the team of the note or of the root note, and the intermediate note has its own team */
      {
        roleInRootTeam: null,
        intermidiateTeamDefined: true,
        roleInIntermidiateTeam: null,
        expectedMessage: 'Permission denied',
        expectedStatusCode: 403,
      },
      /** Returns 200 and note settings if user is in the intermediate note team with the write role, even if the root note team has no such user */
      {
        roleInRootTeam: null,
        intermidiateTeamDefined: true,
        roleInIntermidiateTeam: MemberRole.Write,
        expectedStatusCode: 200,
      },
      /** Returns note settings with 200 status if the role in the intermediate note team is lower than in the root note team */
      {
        roleInRootTeam: MemberRole.Write,
        intermidiateTeamDefined: true,
        roleInIntermidiateTeam: MemberRole.Read,
        expectedStatusCode: 200,
      },
      /** Returns note settings with 200 status if the role in the intermediate note team is higher than in the root note team */
      {
        roleInRootTeam: MemberRole.Read,
        intermidiateTeamDefined: true,
        roleInIntermidiateTeam: MemberRole.Write,
        expectedStatusCode: 200,
      },
    ])
    ('Get note settings by public id with recursive access check', async ({ roleInRootTeam, expectedStatusCode, intermidiateTeamDefined, roleInIntermidiateTeam, expectedMessage }) => {
      roleInIntermidiateTeam = roleInIntermidiateTeam ?? undefined;

      /** create three users */
      const creator = await global.db.insertUser();

      const randomGuy = await global.db.insertUser();

      const randomGuy2 = await global.db.insertUser();

      /** create three notes */
      const note = await global.db.insertNote({
        creatorId: creator.id,
      });

      const intermidiateNote = await global.db.insertNote({
        creatorId: creator.id,
      });

      const rootNote = await global.db.insertNote({
        creatorId: creator.id,
      });

      /** create noteSettings for the note */
      const noteSettings = await global.db.insertNoteSetting({
        noteId: note.id,
        isPublic: false,
      });

      /** create note relations */
      await global.db.insertNoteRelation({
        noteId: note.id,
        parentId: intermidiateNote.id,
      });

      await global.db.insertNoteRelation({
        noteId: intermidiateNote.id,
        parentId: rootNote.id,
      });

      /** specify team for root note (randomGuy is in root team) */
      if (roleInRootTeam !== null) {
        await global.db.insertNoteTeam({
          noteId: rootNote.id,
          userId: randomGuy.id,
          role: roleInRootTeam,
        });
      }

      /** specify team for intermidiateNote if randomGuy is not in it */
      if (intermidiateTeamDefined && roleInIntermidiateTeam === undefined) {
        await global.db.insertNoteTeam({
          noteId: intermidiateNote.id,
          userId: randomGuy2.id,
          role: MemberRole.Write,
        });
      }

      /** specify team for intermidiateNote if randomGuy is in it */
      if (intermidiateTeamDefined && roleInIntermidiateTeam !== undefined) {
        await global.db.insertNoteTeam({
          noteId: intermidiateNote.id,
          userId: randomGuy.id,
          role: roleInIntermidiateTeam,
        });
      }

      const accessToken = global.auth(randomGuy.id);

      const response = await global.api?.fakeRequest({
        method: 'GET',
        headers: {
          authorization: `Bearer ${accessToken}`,
        },
        url: `/note-settings/${note.publicId}`,
      });

      const body = response?.json();

      expect(response?.statusCode).toBe(expectedStatusCode);

      if (expectedMessage !== undefined) {
        expect(body.message).toMatchObject(expectedMessage);
      } else {
        expect(body).toMatchObject(
          {
            isPublic: false,
            invitationHash: noteSettings.invitationHash,
            sidebarPosition: 'content',
            team:
              [
                {
                  role: MemberRole.Write,
                  user: {
                    id: creator.id,
                  },
                },
              ],
          });
      }
    });

    test('Returns 404 when note settings with specified note public id do not exist', async () => {
      const nonexistentId = 'ishvm5qH84';

      const response = await global.api?.fakeRequest({
        method: 'GET',
        url: `/note-settings/${nonexistentId}`,
      });

      expect(response?.statusCode).toBe(404);

      expect(response?.json()).toStrictEqual({ message: 'Note not found' });
    });

    test.each([
      { id: 'mVz3iHuez',
        expectedMessage: 'params/notePublicId must NOT have fewer than 10 characters' },

      { id: 'cR8eqF1mFf0',
        expectedMessage: 'params/notePublicId must NOT have more than 10 characters' },

      { id: '+=*&*5%&&^&-',
        expectedMessage: '\'/note-settings/+=*&*5%&&^&-\' is not a valid url component' },
    ])
    ('Returns 400 when public id of the note settings has incorrect characters and length', async ({ id, expectedMessage }) => {
      const response = await global.api?.fakeRequest({
        method: 'GET',
        url: `/note-settings/${id}`,
      });

      expect(response?.statusCode).toBe(400);

      expect(response?.json().message).toStrictEqual(expectedMessage);
    });
  });

  describe('GET /note-settings/:notePublicId/team ', () => {
    test.each([
      /** Returns 200 if user is a team member with a Write role */
      {
        role: MemberRole.Write,
        isAuthorized: true,
        expectedStatusCode: 200,
      },

      /** Returns 403 if user is a team member with a Read role */
      {
        role: MemberRole.Read,
        isAuthorized: true,
        expectedStatusCode: 403,
        expectedMessage: 'Permission denied',
      },

      /** Returns 401 when the user is not authorized */
      {
        role: null,
        isAuthorized: false,
        expectedStatusCode: 401,
        expectedMessage: 'You must be authenticated to access this resource',
      },

      /** Returns 403 when the the user is not in the team */
      {
        role: null,
        isAuthorized: true,
        expectedStatusCode: 403,
        expectedMessage: 'Permission denied',
      },
    ])
    ('Get note team by public id', async ({ role, isAuthorized, expectedStatusCode, expectedMessage }) => {
      /** Create test user - creator of a note */
      const creator = await global.db.insertUser();

      /** Create test user */
      const user = await global.db.insertUser();

      /** Create test note */
      const note = await global.db.insertNote({
        creatorId: creator.id,
      });

      /** Create test team */
      if (role !== null) {
        await global.db.insertNoteTeam({
          noteId: note.id,
          userId: user.id,
          role: role,
        });
      }

      /** If user is not authorized, the access token is empty */
      let accessToken = '';

      if (isAuthorized) {
        accessToken = global.auth(user.id);
      }

      const response = await global.api?.fakeRequest({
        method: 'GET',
        headers: {
          authorization: `Bearer ${accessToken}`,
        },
        url: `/note-settings/${note.publicId}/team`,
      });

      expect(response?.statusCode).toBe(expectedStatusCode);

      if (expectedStatusCode === 200) {
        expect(response?.json()).toMatchObject([
          {
            noteId: note.id,
            role: MemberRole.Write,
            userId: creator.id,
          },
          {
            noteId: note.id,
            role: MemberRole.Write,
            userId: user.id,
          }]);
      } else {
        expect(response?.json()).toStrictEqual(
          {
            message: expectedMessage,
          });
      }
    });

    test('Returns each member of the note and of its parent notes once with the highest role', async () => {
      const creator = await global.db.insertUser();
      const ownMember = await global.db.insertUser();
      const parentMember = await global.db.insertUser();
      const sharedMember = await global.db.insertUser();

      const parentNote = await global.db.insertNote({
        creatorId: creator.id,
      });

      await global.db.insertNoteTeam({
        noteId: parentNote.id,
        userId: parentMember.id,
        role: MemberRole.Read,
      });

      await global.db.insertNoteTeam({
        noteId: parentNote.id,
        userId: sharedMember.id,
        role: MemberRole.Write,
      });

      const childNote = await global.db.insertNote({
        creatorId: creator.id,
      });

      await global.db.insertNoteRelation({
        noteId: childNote.id,
        parentId: parentNote.id,
      });

      await global.db.insertNoteTeam({
        noteId: childNote.id,
        userId: ownMember.id,
        role: MemberRole.Write,
      });

      await global.db.insertNoteTeam({
        noteId: childNote.id,
        userId: sharedMember.id,
        role: MemberRole.Read,
      });

      const accessToken = global.auth(creator.id);

      const response = await global.api?.fakeRequest({
        method: 'GET',
        headers: {
          authorization: `Bearer ${accessToken}`,
        },
        url: `/note-settings/${childNote.publicId}/team`,
      });

      expect(response?.statusCode).toBe(200);
      expect(response?.json()).toMatchObject([
        {
          noteId: childNote.id,
          role: MemberRole.Write,
          userId: creator.id,
        },
        {
          noteId: childNote.id,
          role: MemberRole.Write,
          userId: ownMember.id,
        },
        {
          noteId: parentNote.id,
          role: MemberRole.Write,
          userId: sharedMember.id,
        },
        {
          noteId: parentNote.id,
          role: MemberRole.Read,
          userId: parentMember.id,
        },
      ]);
    });

    test('Returns status 404 when the public id does not exist', async () => {
      const nonexistentId = 'ishvm5qH84';

      const response = await global.api?.fakeRequest({
        method: 'GET',
        url: `/note-settings/${nonexistentId}/team`,
      });

      expect(response?.statusCode).toBe(404);

      expect(response?.json()).toStrictEqual({ message: 'Note not found' });
    });

    test.each([
      { id: 'mVz3iHuez',
        expectedMessage: 'params/notePublicId must NOT have fewer than 10 characters' },

      { id: 'cR8eqF1mFf0',
        expectedMessage: 'params/notePublicId must NOT have more than 10 characters' },

      { id: '+=*&*5%&&^&-',
        expectedMessage: '\'/note-settings/+=*&*5%&&^&-/team\' is not a valid url component' },
    ])
    ('Returns 400 when public id of the note settings has incorrect characters and length', async ({ id, expectedMessage }) => {
      const response = await global.api?.fakeRequest({
        method: 'GET',
        url: `/note-settings/${id}/team`,
      });

      expect(response?.statusCode).toBe(400);

      expect(response?.json().message).toStrictEqual(expectedMessage);
    });
  });

  describe('PATCH /note-settings/:notePublicId ', () => {
    test.each([
      /** Returns 200 if user is a team member with a Write role */
      {
        role: MemberRole.Write,
        isAuthorized: true,
        expectedStatusCode: 200,
      },

      /** Returns 403 if user is a team member with a Read role */
      {
        role: MemberRole.Read,
        isAuthorized: true,
        expectedStatusCode: 403,
      },

      /** Returns 403 if user is not in the team */
      {
        role: null,
        isAuthorized: true,
        expectedStatusCode: 403,
      },

      /** Returns 401 if user is not authorized */
      {
        role: null,
        isAuthorized: false,
        expectedStatusCode: 401,
      },
    ])
    ('Update note settings by public id', async ({ role, isAuthorized, expectedStatusCode }) => {
      /** Create test user - creator of a note */
      const creator = await global.db.insertUser();

      /** Create test user */
      const user = await global.db.insertUser();

      /** Create test note for created user */
      const note = await global.db.insertNote({
        creatorId: creator.id,
      });

      /** Create test note settings for created note */
      await global.db.insertNoteSetting({
        noteId: note.id,
        isPublic: true,
      });

      /** Create test team if user is in team */
      if (role !== null) {
        await global.db.insertNoteTeam({
          noteId: note.id,
          userId: user.id,
          role: role,
        });
      }

      /** If user is not authorized, accessToken is empty */
      let accessToken = '';

      if (isAuthorized) {
        accessToken = global.auth(user.id);
      }

      const response = await global.api?.fakeRequest({
        method: 'PATCH',
        headers: {
          authorization: `Bearer ${accessToken}`,
        },
        body: {
          isPublic: false,
          cover: 'new-image.png',
          sidebarPosition: 'edge',
        },
        url: `/note-settings/${note.publicId}`,
      });

      expect(response?.statusCode).toBe(expectedStatusCode);

      if (expectedStatusCode === 200) {
        expect(response?.json().isPublic).toBe(false);
        expect(response?.json().cover).toBe('new-image.png');
        expect(response?.json().sidebarPosition).toBe('edge');
      }
    });

    test('Returns status 406 when the public id does not exist', async () => {
      const nonexistentId = 'ishvm5qH84';

      const response = await global.api?.fakeRequest({
        method: 'PATCH',
        url: `/note-settings/${nonexistentId}`,
      });

      expect(response?.statusCode).toBe(406);

      expect(response?.json()).toStrictEqual({ message: 'Note not found' });
    });

    test.each([
      { id: 'mVz3iHuez',
        expectedMessage: 'params/notePublicId must NOT have fewer than 10 characters' },

      { id: 'cR8eqF1mFf0',
        expectedMessage: 'params/notePublicId must NOT have more than 10 characters' },

      { id: '+=*&*5%&&^&-',
        expectedMessage: '\'/note-settings/+=*&*5%&&^&-\' is not a valid url component' },
    ])
    ('Returns 400 when public id of the note settings has incorrect characters and length', async ({ id, expectedMessage }) => {
      const response = await global.api?.fakeRequest({
        method: 'PATCH',
        url: `/note-settings/${id}`,
      });

      expect(response?.statusCode).toBe(400);

      expect(response?.json().message).toStrictEqual(expectedMessage);
    });
  });

  describe('PATCH /note-settings/:notePublicId/invitation-hash ', () => {
    test.each([
      /** Returns 200 if user is a team member with a Write role */
      {
        role: MemberRole.Write,
        isAuthorized: true,
        expectedStatusCode: 200,
      },

      /** Returns 403 if user is a team member with a Read role */
      {
        role: MemberRole.Read,
        isAuthorized: true,
        expectedStatusCode: 403,
      },

      /** Returns 403 if user is not in the team */
      {
        role: null,
        isAuthorized: true,
        expectedStatusCode: 403,
      },

      /** Returns 401 if user is not authorized */
      {
        role: null,
        isAuthorized: false,
        expectedStatusCode: 401,
      },
    ])
    ('Generate invitation hash', async ({ role, isAuthorized, expectedStatusCode }) => {
      /** Create test user - creator of a note */
      const creator = await global.db.insertUser();

      /** Create test user */
      const user = await global.db.insertUser();

      /** Create test note */
      const note = await global.db.insertNote({
        creatorId: creator.id,
      });

      /** Create test note settings */
      const noteSettings = await global.db.insertNoteSetting({
        noteId: note.id,
        isPublic: true,
      });

      /** Create test team if user is in team */
      if (role !== null) {
        await global.db.insertNoteTeam({
          noteId: note.id,
          userId: user.id,
          role: role,
        });
      }

      /** If user is not authorized, accessToken is empty */
      let accessToken = '';

      if (isAuthorized) {
        accessToken = global.auth(user.id);
      }

      const response = await global.api?.fakeRequest({
        method: 'PATCH',
        headers: {
          authorization: `Bearer ${accessToken}`,
        },
        body: {
          isPublic: false,
        },
        url: `/note-settings/${note.publicId}/invitation-hash`,
      });

      expect(response?.statusCode).toBe(expectedStatusCode);

      if (expectedStatusCode === 200) {
        expect(response?.json().invitationHash).not.toBe('');

        expect(response?.json().invitationHash).toHaveLength(10);

        /** check if invitation hash is different than the previous */
        expect(response?.json().invitationHash).not.toBe(noteSettings.invitationHash);
      }
    });

    test('Returns status 406 when the public id does not exist', async () => {
      const nonexistentId = 'ishvm5qH84';

      const response = await global.api?.fakeRequest({
        method: 'PATCH',
        url: `/note-settings/${nonexistentId}/invitation-hash`,
      });

      expect(response?.statusCode).toBe(406);

      expect(response?.json()).toStrictEqual({ message: 'Note not found' });
    });

    test.each([
      { id: 'mVz3iHuez',
        expectedMessage: 'params/notePublicId must NOT have fewer than 10 characters' },

      { id: 'cR8eqF1mFf0',
        expectedMessage: 'params/notePublicId must NOT have more than 10 characters' },

      { id: '+=*&*5%&&^&-',
        expectedMessage: '\'/note-settings/+=*&*5%&&^&-/invitation-hash\' is not a valid url component' },
    ])
    ('Returns 400 when public id of the note has incorrect characters and length', async ({ id, expectedMessage }) => {
      const response = await global.api?.fakeRequest({
        method: 'PATCH',
        url: `/note-settings/${id}/invitation-hash`,
      });

      expect(response?.statusCode).toBe(400);

      expect(response?.json().message).toStrictEqual(expectedMessage);
    });
  });

  describe('PATCH /note-settings/:notePublicId/team', () => {
    test.each([
      /** Returns 200 if user is a team member with a Write role */
      {
        role: MemberRole.Write,
        isAuthorized: true,
        expectedStatusCode: 200,
      },

      /** Returns 403 if user is a team member with a Read role */
      {
        role: MemberRole.Read,
        isAuthorized: true,
        expectedStatusCode: 403,
      },

      /** Returns 403 if user is not in the team */
      {
        role: null,
        isAuthorized: true,
        expectedStatusCode: 403,
      },

      /** Returns 401 if user is not authorized */
      {
        role: null,
        isAuthorized: false,
        expectedStatusCode: 401,
      },
    ])
    ('Update team member role by user id and note id', async ({ role, isAuthorized, expectedStatusCode }) => {
      /** Create test user - creator of a note */
      const creator = await global.db.insertUser();

      /** Create test user */
      const user = await global.db.insertUser();

      /** Create test note for created user */
      const note = await global.db.insertNote({
        creatorId: creator.id,
      });

      /** Create test team if user is in team */
      if (role !== null) {
        await global.db.insertNoteTeam({
          noteId: note.id,
          userId: user.id,
          role: role,
        });
      }

      /** If user is not authorized, accessToken is empty */
      let accessToken = '';

      if (isAuthorized) {
        accessToken = global.auth(user.id);
      }

      /** Patch member role of existing team member */
      const response = await global.api?.fakeRequest({
        method: 'PATCH',
        headers: {
          authorization: `Bearer ${accessToken}`,
        },
        url: `/note-settings/${note.publicId}/team`,
        body: {
          userId: user.id,
          newRole: MemberRole.Read,
        },
      });

      expect(response?.statusCode).toBe(expectedStatusCode);

      if (expectedStatusCode === 200) {
        expect(response?.body).toBe(MemberRole.Read.toString());
      }
    });

    test('Returns status code 404 and "User does not belong to Note\'s team" message if no such a note exists', async () => {
      /** Create test user */
      const user = await global.db.insertUser();

      /** Create test note for created user */
      const note = await global.db.insertNote({
        creatorId: user.id,
      });

      const accessToken = global.auth(user.id);

      const response = await global.api?.fakeRequest({
        method: 'PATCH',
        headers: {
          authorization: `Bearer ${accessToken}`,
        },
        url: `/note-settings/${note.publicId}/team`,
        body: {
          userId: 15,
          newRole: MemberRole.Write,
        },
      });

      expect(response?.statusCode).toBe(404);
      expect(response?.json().message).toBe('User does not belong to Note\'s team');
    });

    test('Returns status code 403 and message "You can\'t patch creator\'s role" when you patching creator\'s memberRole', async () => {
      const creator = await global.db.insertUser();

      const note = await global.db.insertNote({
        creatorId: creator.id,
      });

      const accessToker = global.auth(creator.id);

      const response = await global.api?.fakeRequest({
        method: 'PATCH',
        headers: {
          authorization: `Bearer ${accessToker}`,
        },
        url: `/note-settings/${note.publicId}/team`,
        body: {
          userId: creator.id,
          newRole: MemberRole.Read,
        },
      });

      expect(response?.statusCode).toBe(403);

      expect(response?.json().message).toBe('You can\'t patch creator\'s role');
    });
  });

  describe('DELETE /:notePublicId/team', () => {
    test.each([
      /** Returns 200 if user is a team member with a Write role */
      {
        role: MemberRole.Write,
        isAuthorized: true,
        expectedStatusCode: 200,
      },

      /** Returns 403 if user is a team member with a Read role */
      {
        role: MemberRole.Read,
        isAuthorized: true,
        expectedStatusCode: 403,
      },

      /** Returns 403 if user is not in the team */
      {
        role: null,
        isAuthorized: true,
        expectedStatusCode: 403,
      },

      /** Returns 401 if user is not authorized */
      {
        role: null,
        isAuthorized: false,
        expectedStatusCode: 401,
      },
    ])
    ('Delete user from the team', async ({ role, isAuthorized, expectedStatusCode }) => {
      const creator = await global.db.insertUser();

      const user = await global.db.insertUser();

      const anotherUser = await global.db.insertUser();

      const note = await global.db.insertNote({
        creatorId: creator.id,
      });

      /** Create teset team for user whose role will be changed */
      await global.db.insertNoteTeam({
        noteId: note.id,
        userId: anotherUser.id,
        role: MemberRole.Write,
      });

      /** Create test team if user is in team */
      if (role !== null) {
        await global.db.insertNoteTeam({
          noteId: note.id,
          userId: user.id,
          role: role,
        });
      }

      /** If user is not authorized, accessToken is empty */
      let accessToken = '';

      if (isAuthorized) {
        accessToken = global.auth(user.id);
      }

      let response = await global.api?.fakeRequest({
        method: 'DELETE',
        headers: {
          authorization: `Bearer ${accessToken}`,
        },
        url: `/note-settings/${note.publicId}/team`,
        body: {
          userId: anotherUser.id,
        },
      });

      expect(response?.statusCode).toBe(expectedStatusCode);

      if (expectedStatusCode === 200) {
        expect(response?.json()).toBe(anotherUser.id);

        response = await global.api?.fakeRequest({
          method: 'GET',
          headers: {
            authorization: `Bearer ${accessToken}`,
          },
          url: `/note-settings/${note.publicId}/team`,
        });

        expect(response?.json()).toMatchObject([
          {
            noteId: note.id,
            userId: creator.id,
            role: MemberRole.Write,
          },
          {
            noteId: note.id,
            userId: user.id,
            role: role,
          },
        ]);
      }
    });

    test('Returns status code 403 and message "You can\'t remove note\'s creator from the team" when you are trying to remove creator from the team', async () => {
      /** Create test user - creator of a note */
      const creator = await global.db.insertUser();

      /** Create test note */
      const note = await global.db.insertNote({
        creatorId: creator.id,
      });

      const accessToken = global.auth(creator.id);

      const response = await global.api?.fakeRequest({
        method: 'DELETE',
        headers: {
          authorization: `Bearer ${accessToken}`,
        },
        url: `/note-settings/${note.publicId}/team`,
        body: {
          userId: creator.id,
        },
      });

      expect(response?.statusCode).toBe(403);

      expect(response?.json().message).toBe('You can\'t remove note\'s creator from the team');
    });

    test('Returns status code 403 and message "You can\'t remove yourself from the team"', async () => {
      /** Create note creator */
      const creator = await global.db.insertUser();
      /** Create test user - member of the team, different from the creator */
      const user = await global.db.insertUser();

      /** Create test note */
      const note = await global.db.insertNote({
        creatorId: creator.id,
      });

      /** Add test user to the note with a Write role */
      await global.db.insertNoteTeam({
        noteId: note.id,
        userId: user.id,
        role: MemberRole.Write,
      });

      const accessToken = global.auth(user.id);

      const response = await global.api?.fakeRequest({
        method: 'DELETE',
        headers: {
          authorization: `Bearer ${accessToken}`,
        },
        url: `/note-settings/${note.publicId}/team`,
        body: {
          userId: user.id,
        },
      });

      expect(response?.statusCode).toBe(403);

      expect(response?.json().message).toBe('You can\'t remove yourself from the team');
    });
  });

  describe('DELETE /:notePublicId/team', () => {
    test('User is removed from the team by a team member with a Write role', async () => {
      const creator = await global.db.insertUser();

      const RandomGuy = await global.db.insertUser({
        email: 'randomGuy@CodeXmail.com',
        name: 'random guy',
      });

      const note = await global.db.insertNote({
        creatorId: creator.id,
      });

      await global.db.insertNoteTeam({
        noteId: note.id,
        userId: RandomGuy.id,
        role: MemberRole.Write,
      });

      const accessToken = global.auth(creator.id);

      let response = await global.api?.fakeRequest({
        method: 'DELETE',
        headers: {
          authorization: `Bearer ${accessToken}`,
        },
        url: `/note-settings/${note.publicId}/team`,
        body: {
          userId: RandomGuy.id,
        },
      });

      expect(response?.statusCode).toBe(200);

      expect(response?.json()).toBe(RandomGuy.id);

      response = await global.api?.fakeRequest({
        method: 'GET',
        headers: {
          authorization: `Bearer ${accessToken}`,
        },
        url: `/note-settings/${note.publicId}/team`,
      });

      expect(response?.json()).toMatchObject([
        {
          noteId: note.id,
          userId: creator.id,
          role: 1,
        },
      ]);
    });

    test('Returns status code 403 and message "You can\'t remove note\'s creator from the team" when you are trying to remove creator from the team', async () => {
      const creator = await global.db.insertUser();

      const note = await global.db.insertNote({
        creatorId: creator.id,
      });

      const accessToken = global.auth(creator.id);

      const response = await global.api?.fakeRequest({
        method: 'DELETE',
        headers: {
          authorization: `Bearer ${accessToken}`,
        },
        url: `/note-settings/${note.publicId}/team`,
        body: {
          userId: creator.id,
        },
      });

      expect(response?.statusCode).toBe(403);

      expect(response?.json().message).toBe('You can\'t remove note\'s creator from the team');
    });
  });
});
