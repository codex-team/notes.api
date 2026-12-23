import type { Note, NoteContent, NoteInternalId, NotePublicId } from '@domain/entities/note.js';
import type NoteRepository from '@repository/note.repository.js';
import type NoteVisitsRepository from '@repository/noteVisits.repository.js';
import { createPublicId } from '@infrastructure/utils/id.js';
import { DomainError } from '@domain/entities/DomainError.js';
import { NoteUpdateConflictError } from '@domain/entities/NoteUpdateConflictError.js';
import type NoteRelationsRepository from '@repository/noteRelations.repository.js';
import type EditorToolsRepository from '@repository/editorTools.repository.js';
import type User from '@domain/entities/user.js';
import type { NoteList } from '@domain/entities/noteList.js';
import type NoteHistoryRepository from '@repository/noteHistory.repository.js';
import type { NoteHistoryMeta, NoteHistoryRecord, NoteHistoryPublic } from '@domain/entities/noteHistory.js';
import type { NoteHierarchy } from '@domain/entities/NoteHierarchy.js';
import type { DomainLogger } from '@infrastructure/logging/domainLoggerInterface.js';

/**
 * Note service
 */
export default class NoteService {
  /**
   * Note repository
   */
  public noteRepository: NoteRepository;

  /**
   * Note relationship repository
   */
  public noteRelationsRepository: NoteRelationsRepository;

  /**
   * Note visits repository
   */
  public noteVisitsRepository: NoteVisitsRepository;

  /**
   * Edtor tools repository
   */
  public editorToolsRepository: EditorToolsRepository;

  /**
   * Note history repository
   */
  public noteHistoryRepository: NoteHistoryRepository;

  /**
   * Logger instance
   */
  private logger: DomainLogger;

  /**
   * Number of the notes to be displayed on one page
   * it is used to calculate offset and limit for getting notes that the user has recently opened
   */
  private readonly noteListPortionSize = 30;

  /**
   * Constant used for checking that content changes are valuable enough to save updated note content to the history
   */
  private readonly valuableContentChangesLength = 100;

  /**
   * Note service constructor
   * @param noteRepository - note repository
   * @param noteRelationsRepository - note relationship repository
   * @param noteVisitsRepository - note visits repository
   * @param editorToolsRepository - editor tools repositoryn
   * @param noteHistoryRepository - note history repository
   * @param logger - domain logger
   */
  constructor(noteRepository: NoteRepository, noteRelationsRepository: NoteRelationsRepository, noteVisitsRepository: NoteVisitsRepository, editorToolsRepository: EditorToolsRepository, noteHistoryRepository: NoteHistoryRepository, logger: DomainLogger) {
    this.noteRepository = noteRepository;
    this.noteRelationsRepository = noteRelationsRepository;
    this.noteVisitsRepository = noteVisitsRepository;
    this.editorToolsRepository = editorToolsRepository;
    this.noteHistoryRepository = noteHistoryRepository;
    this.logger = logger;
  }

  /**
   * Adds note
   * @param content - note content
   * @param creatorId - note creator
   * @param parentPublicId - parent note if exist
   * @param tools - editor tools that were used in a note content
   * @returns added note object
   */
  public async addNote(content: Note['content'], creatorId: Note['creatorId'], parentPublicId: Note['publicId'] | undefined, tools: Note['tools']): Promise<Note> {
    const note = await this.noteRepository.addNote({
      publicId: createPublicId(),
      content,
      creatorId,
      tools,
    });

    /**
     * First note save always goes to the note history
     */
    await this.noteHistoryRepository.createNoteHistoryRecord({
      content,
      userId: creatorId,
      noteId: note.id,
      tools,
    });

    if (parentPublicId !== undefined) {
      const parentNote = await this.getNoteByPublicId(parentPublicId);

      if (parentNote === null) {
        throw new DomainError(`Incorrect parent note`);
      }

      await this.noteRelationsRepository.addNoteRelation(note.id, parentNote.id);
    }

    this.logger.info('Note created', {
      noteId: note.id,
      creatorId,
      parentPublicId,
    });

    return note;
  }

  /**
   * @todo Build a note tree and delete all descendants of a deleted note
   */
  /**
   * Deletes note by id
   * @param id - note internal id
   */
  public async deleteNoteById(id: NoteInternalId): Promise<boolean> {
    /**
     * @todo If the note has not been deleted,
     * we must reset the note_relations database to its original state
     */
    const hasRelation = await this.noteRelationsRepository.hasRelation(id);

    if (hasRelation) {
      const isNoteRelationsDeleted = await this.noteRelationsRepository.deleteNoteRelationsByNoteId(id);

      if (isNoteRelationsDeleted === false) {
        throw new DomainError(`Relation with noteId ${id} was not deleted`);
      }
    }

    /**
     * Delete all note history records on note deletion
     */
    await this.noteHistoryRepository.deleteNoteHistoryByNoteId(id);

    const isNoteDeleted = await this.noteRepository.deleteNoteById(id);

    if (isNoteDeleted === false) {
      throw new DomainError(`Note with id ${id} was not deleted`);
    }

    this.logger.info('Note deleted', {
      noteId: id,
      hadRelation: hasRelation,
    });

    return isNoteDeleted;
  }

  /**
   * Updates a note
   * @param id - note internal id
   * @param content - new content
   * @param noteTools - tools which are used in note
   * @param userId - id of the user that made changes
   * @param expectedUpdatedAt - update the note only if it was last updated at this time
   * @throws NoteUpdateConflictError if the note was changed after the expected version
   */
  public async updateNoteContentAndToolsById(id: NoteInternalId, content: Note['content'], noteTools: Note['tools'], userId: User['id'], expectedUpdatedAt?: Date): Promise<Note> {
    const areChangesSignificant = await this.areContentChangesSignificant(id, content);

    const updatedNote = await this.noteRepository.updateNoteContentAndToolsById(id, content, noteTools, expectedUpdatedAt);

    if (updatedNote === null) {
      if (expectedUpdatedAt !== undefined) {
        throw new NoteUpdateConflictError();
      }

      throw new DomainError(`Note with id ${id} was not updated`);
    }

    /**
     * If content changes are valuable, they will be saved to note history
     */
    if (areChangesSignificant) {
      await this.noteHistoryRepository.createNoteHistoryRecord({
        content,
        userId: userId,
        noteId: id,
        tools: noteTools,
      });
    };

    this.logger.debug('Note updated', {
      noteId: id,
      userId,
    });

    return updatedNote;
  }

  /**
   * Unlink parent note from the current note
   * @param noteId - id of note to unlink parent
   */
  public async unlinkParent(noteId: NoteInternalId): Promise<boolean> {
    const result = await this.noteRelationsRepository.unlinkParent(noteId);

    this.logger.info('Note parent unlinked', {
      noteId,
    });

    return result;
  }

  /**
   * Returns note by id
   * @param id - note internal id
   */
  public async getNoteById(id: NoteInternalId): Promise<Note> {
    const note = await this.noteRepository.getNoteById(id);

    if (note === null) {
      throw new DomainError(`Note with id ${id} was not found`);
    }

    return note;
  }

  /**
   * Returns note by public id
   * @param publicId - note public id
   */
  public async getNoteByPublicId(publicId: NotePublicId): Promise<Note> {
    const note = await this.noteRepository.getNoteByPublicId(publicId);

    if (note === null) {
      throw new DomainError(`Note with public id ${publicId} was not found`);
    }

    return note;
  }

  /**
   * Gets note by custom hostname
   * @param hostname - hostname
   * @returns note
   */
  public async getNoteByHostname(hostname: string): Promise<Note | null> {
    return await this.noteRepository.getNoteByHostname(hostname);
  }

  /**
   * Get parent note id by note id
   * @param noteId - id of the current note
   */
  public async getParentNoteIdByNoteId(noteId: NoteInternalId): Promise<NoteInternalId | null> {
    return await this.noteRelationsRepository.getParentNoteIdByNoteId(noteId);
  }

  /**
   * Get ids of the note and of all its parent notes up to the root, starting from the note itself
   * @param noteId - id of the current note
   */
  public async getNoteWithAncestorsIds(noteId: NoteInternalId): Promise<NoteInternalId[]> {
    return await this.noteRelationsRepository.getNoteWithAncestorsIds(noteId);
  }

  /**
   * Returns recent notes visited by user, ordered by time of last visit
   * @param userId - id of the user
   * @param page - number of current page
   * @returns list of the notes ordered by time of last visit
   */
  public async getRecentNotesByUserId(userId: User['id'], page: number): Promise<NoteList> {
    const offset = (page - 1) * this.noteListPortionSize;

    return {
      items: await this.noteRepository.getRecentNotesByUserId(userId, offset, this.noteListPortionSize),
    };
  }

  /**
   * Returns notes created by user, ordered by creation time
   * @param userId - id of the user
   * @param page - number of current page
   * @returns list of the notes ordered by creation time
   */
  public async getNotesByCreatorId(userId: User['id'], page: number): Promise<NoteList> {
    const offset = (page - 1) * this.noteListPortionSize;

    return {
      items: await this.noteRepository.getNotesByCreatorId(userId, offset, this.noteListPortionSize),
    };
  }

  /**
   * Create note relation
   * @param noteId - id of the current note
   * @param parentPublicId - id of the parent note
   */
  public async createNoteRelation(noteId: NoteInternalId, parentPublicId: NotePublicId): Promise<Note> {
    const currenParentNote = await this.noteRelationsRepository.getParentNoteIdByNoteId(noteId);

    /**
     * Check if the note already has a parent
     */
    if (currenParentNote !== null) {
      throw new DomainError(`Note already has parent note`);
    }

    const parentNote = await this.noteRepository.getNoteByPublicId(parentPublicId);

    if (parentNote === null) {
      throw new DomainError(`Incorrect parent note Id`);
    }

    let parentNoteId: number | null = parentNote.id;

    /**
     * This loop checks for cyclic reference when updating a note's parent.
     */
    while (parentNoteId !== null) {
      if (parentNoteId === noteId) {
        throw new DomainError(`Forbidden relation. Note can't be a child of own child`);
      }

      parentNoteId = await this.noteRelationsRepository.getParentNoteIdByNoteId(parentNoteId);
    }

    const isCreated = await this.noteRelationsRepository.addNoteRelation(noteId, parentNote.id);

    if (!isCreated) {
      throw new DomainError(`Relation was not created`);
    }

    this.logger.info('Note relation created', {
      noteId,
      parentNoteId: parentNote.id,
    });

    return parentNote;
  }

  /**
   * Update note relation
   * @param noteId - id of the current note
   * @param parentPublicId - id of the new parent note
   */
  public async updateNoteRelation(noteId: NoteInternalId, parentPublicId: NotePublicId): Promise<boolean> {
    const currentParentId = await this.noteRelationsRepository.getParentNoteIdByNoteId(noteId);

    const parentNote = await this.noteRepository.getNoteByPublicId(parentPublicId);

    if (parentNote === null) {
      throw new DomainError(`Incorrect parent note`);
    }

    let parentNoteId: number | null = parentNote.id;

    /**
     * This loop checks for cyclic reference when updating a note's parent.
     */
    while (parentNoteId !== null) {
      if (parentNoteId === noteId) {
        throw new DomainError(`Forbidden relation. Note can't be a child of own child`);
      }

      parentNoteId = await this.noteRelationsRepository.getParentNoteIdByNoteId(parentNoteId);
    }

    const result = await this.noteRelationsRepository.updateNoteRelationById(noteId, parentNote.id);

    this.logger.info('Note relation changed', {
      noteId,
      oldParentId: currentParentId ?? undefined,
      newParentId: parentNote.id,
    });

    return result;
  };

  /**
   * Raise domain error if tools, that are in note content are not specified in tools array
   * @param tools - editor tools that were used in a note content
   * @param content - content of the note
   * @todo validate tool ids
   */
  public async validateNoteTools(tools: Note['tools'], content: Note['content'] | Record<string, never>): Promise<void> {
    /**
     * Set of the tools that are used in note
     */
    const toolsInContent = Array.from(new Set(content.blocks.map(block => block.type)));

    /**
     * Tools that are specified in tools array
     */
    const passedToolsNames = tools.map(tool => tool.name);
    const passedToolsIds = tools.map(tool => tool.id);
    /**
     * Check that all tools used in note are specified in toolsInContent array
     */
    const toolsAreSpicified = toolsInContent.every((toolName) => {
      return passedToolsNames.includes(toolName);
    });

    if (!toolsAreSpicified) {
      throw new DomainError('Incorrect tools passed');
    }

    /**
     * Extra tools specified
     */
    if (tools.length !== toolsInContent.length) {
      throw new DomainError('Incorrect tools passed');
    }

    /**
     * Validate tool ids
     */
    try {
      await this.editorToolsRepository.getToolsByIds(passedToolsIds);
    } catch {
      throw new DomainError('Incorrect tools passed');
    }
  }

  /**
   * Get note public id by it's internal id
   * Used for making entities that use NoteInternalId public
   * @param id - internal id of the note
   * @returns note public id
   */
  public async getNotePublicIdByInternal(id: NoteInternalId): Promise<NotePublicId> {
    const note = await this.noteRepository.getNoteById(id);

    if (note === null) {
      throw new DomainError(`Note with id ${id} was not found`);
    }

    return note.publicId;
  }

  /**
   * Check if content changes are valuable enough to save currently changed note to the history
   * The sufficiency of changes is determined by the length of the content change
   * @param noteId - id of the note that is currently changed
   * @param content - updated note content
   * @returns - boolean, true if changes are valuable enough, false otherwise
   */
  public async areContentChangesSignificant(noteId: NoteInternalId, content: Note['content']): Promise<boolean> {
    const currentlySavedNoteContent = (await this.noteHistoryRepository.getLastContentVersion(noteId));

    if (currentlySavedNoteContent === undefined) {
      throw new DomainError('No history for the note found');
    }

    const currentContentLength = currentlySavedNoteContent.blocks.reduce((length, block) => {
      length += JSON.stringify(block.data).length;

      return length;
    }, 0);

    const patchedContentLength = content.blocks.reduce((length, block) => {
      length += JSON.stringify(block.data).length;

      return length;
    }, 0);

    if (Math.abs(currentContentLength - patchedContentLength) >= this.valuableContentChangesLength) {
      return true;
    }

    return false;
  }

  /**
   * Get all note content change history metadata (without actual content)
   * Used for preview of all changes of the note content
   * @param noteId - id of the note
   * @returns - array of metadata of note changes history
   */
  public async getNoteHistoryByNoteId(noteId: Note['id']): Promise<NoteHistoryMeta[]> {
    return await this.noteHistoryRepository.getNoteHistoryByNoteId(noteId);
  }

  /**
   * Get concrete history record of the note
   * Used for showing some of the note content versions
   * @param id - id of the note history record
   * @returns full public note history record with user information or raises domain error if record not found
   */
  public async getHistoryRecordById(id: NoteHistoryRecord['id']): Promise<NoteHistoryPublic> {
    const noteHistoryRecord = await this.noteHistoryRepository.getHistoryRecordById(id);

    if (noteHistoryRecord === null) {
      throw new DomainError('This version of the note not found');
    }

    /**
     * Resolve note history record for it to be public
     * changes noteId from internal to public
     */
    const noteHistoryPublic = {
      id: noteHistoryRecord.id,
      noteId: await this.getNotePublicIdByInternal(noteHistoryRecord.noteId),
      userId: noteHistoryRecord.userId,
      content: noteHistoryRecord.content,
      tools: noteHistoryRecord.tools,
      createdAt: noteHistoryRecord.createdAt,
      user: noteHistoryRecord.user,
    };

    return noteHistoryPublic;
  }

  /**
   * Return a sequence of parent notes for the given note id.
   * @param noteId - id of the note to get parent structure
   * @returns - array of notes that are parent structure of the note
   */
  public async getNoteParents(noteId: NoteInternalId): Promise<Note[]> {
    const noteIds: NoteInternalId[] = await this.noteRelationsRepository.getNoteParentsIds(noteId);
    const noteParents = await this.noteRepository.getNotesByIds(noteIds);

    return noteParents;
  }

  /**
   * Return a tree structure of notes with childNotes for the given note id.
   * The sidebar position is returned on the root node only.
   * @param noteId - id of the note to get structure
   * @returns - Object of notes.
   */
  public async getNoteHierarchy(noteId: NoteInternalId): Promise<NoteHierarchy | null> {
    const ultimateParent = await this.noteRelationsRepository.getUltimateParentNoteId(noteId);

    // If there is no ultimate parent, the provided noteId is the ultimate parent
    const rootNoteId = ultimateParent ?? noteId;

    const notesRows = await this.noteRepository.getNoteTreeByNoteId(rootNoteId);

    const notesMap = new Map<NoteInternalId, NoteHierarchy>();

    let root: NoteHierarchy | null = null;

    if (!notesRows || notesRows.length === 0) {
      return null;
    }

    // Step 1: Parse and initialize all notes
    notesRows.forEach((note) => {
      notesMap.set(note.noteId, {
        noteId: note.publicId,
        noteTitle: this.getTitleFromContent(note.content),
        childNotes: null,
      });
    });

    // Step 2: Build hierarchy
    notesRows.forEach((note) => {
      if (note.parentId === null) {
        root = notesMap.get(note.noteId) ?? null;
        if (root !== null) {
          root.sidebarPosition = note.sidebarPosition;
        }
      } else {
        const parent = notesMap.get(note.parentId);

        if (parent) {
          // Initialize childNotes as an array if it's null
          if (parent.childNotes === null) {
            parent.childNotes = [];
          }
          parent.childNotes?.push(notesMap.get(note.noteId)!);
        }
      }
    });

    return root;
  }

  /**
   * Get the title of the note
   * @param content - content of the note
   * @returns the title of the note
   */
  public getTitleFromContent(content: NoteContent): string {
    const limitCharsForNoteTitle = 50;
    const firstNoteBlock = content.blocks[0];
    const text = (firstNoteBlock?.data as { text?: string })?.text;

    if (text === undefined || text.trim() === '') {
      return 'Untitled';
    }

    return text.replace(/&nbsp;/g, ' ').slice(0, limitCharsForNoteTitle);
  };
}
