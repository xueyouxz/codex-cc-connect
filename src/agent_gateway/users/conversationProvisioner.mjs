export class ConversationProvisioner {
  constructor({
    userStore,
    projectResolver,
    conversationStore,
    processManager,
  }) {
    this.userStore = userStore;
    this.projectResolver = projectResolver;
    this.conversationStore = conversationStore;
    this.processManager = processManager;
  }

  async ensure(event, { forceNew = false, openProcess = true } = {}) {
    const user = await this.findOrCreateUser(event);
    let conversation = forceNew
      ? null
      : await this.conversationStore.findLatestForUser(user.id);
    let project;
    let created = false;

    if (!conversation) {
      project = await this.projectResolver.create(user.id);
      conversation = await this.conversationStore.create({
        userId: user.id,
        projectId: project.id,
      });
      created = true;
    } else {
      project = await this.projectResolver.resolve(
        user.id,
        conversation.projectId,
      );
    }

    if (openProcess) {
      await this.processManager.open({
        conversationId: conversation.id,
        project,
        projectEnvironment: this.projectResolver.scholarAioEnvironment(project),
        threadId: conversation.threadId,
      });
    }

    return Object.freeze({ user, project, conversation, created });
  }

  async start(event, { projectId = null, openProcess = false } = {}) {
    const user = await this.findOrCreateUser(event);
    const project = projectId
      ? await this.projectResolver.resolve(user.id, projectId)
      : await this.projectResolver.create(user.id);
    const conversation = await this.conversationStore.create({
      userId: user.id,
      projectId: project.id,
    });

    if (openProcess) {
      await this.processManager.open({
        conversationId: conversation.id,
        project,
        projectEnvironment: this.projectResolver.scholarAioEnvironment(project),
        threadId: conversation.threadId,
      });
    }

    return Object.freeze({ user, project, conversation, created: true });
  }

  async findOrCreateUser(event) {
    return this.userStore.findOrCreate({
      externalIdentityHash: event.externalIdentityHash,
      displayName: event.displayName,
    });
  }
}
