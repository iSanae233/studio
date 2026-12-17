# How agents work

Imagine an assistant that checks a project's README. Two people can ask it questions at the same time. They use one agent definition, but each conversation has its own place to wait for messages and keep track of work.

To follow along, open the [file reader example](loops.md#let-one-branch-read-a-file). Watch what changes between `/help` and `/docs What is the release name in README.md?`.

## Follow a message

1. A **channel** receives the message. Playground is a convenient way to send one during development. For external clients, a webhook or the [OpenAI-compatible API](openai-api.md) can serve as the channel.
2. The **router** chooses a session key. The agent and key identify the **session**. In Playground, a new thread starts a separate conversation.
3. The **loop** receives the message through [`session.inbox()`](ops-reference.md#sessioninbox). This TypeScript function decides whether to answer directly, call a model, use a tool or skip the turn.
4. The **runtime** checks permissions and performs the requested operations. [`session.send()`](ops-reference.md#sessionsend) replies through the active channel. The loop can then wait for the next message.

A model provider handles outbound requests from your loop. Configuring a provider does not publish an inbound endpoint. Likewise, you can expose an agent that answers entirely in code, like [echo](quick-start.md).

## Decide what needs to survive

A conversation can outlive its JavaScript VM. An idle session may unload, and a later message can start the loop from the top. A [shell job](shell-jobs.md) runs only when requested and has its own lifetime.

| What the assistant needs | Where to keep it |
| --- | --- |
| The current line of text | A local variable for this turn |
| The ID of a pending check | [Session state](session-lifecycle.md#sessionstate) for this conversation |
| A searchable preference | A [memory profile](memory.md#profiles) with the appropriate user scope |
| A structured record by key | A scoped [store](session-lifecycle.md#raw-stores) |
| The README and its revisions | [Project files](session-lifecycle.md#files) |

Check the [storage backend](memory.md#backends) before relying on data after a restart. A volatile store loses its contents when the process exits.

## Choose the smallest permission

To inspect a known README, the loop can call [`files.read`](ops-reference.md#filesread) directly with the `files` capability. To let a model choose when to read, register the [standard tool](standard-tools.md#filesread) and check the tool policy and skills. Neither approach requires a shell. Review [capabilities](session-lifecycle.md#capabilities) before adding new operations.
