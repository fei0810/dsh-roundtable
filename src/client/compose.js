    // A session can change while the sidebar is mounted. Never use the global
    // composer or its draft as the transport for a direct send.
    function sessionSender(ctx, id) {
      if (!id) return null;
      try {
        const sessions = ctx.get?.('sessions') || ctx.sessions;
        const scope = typeof sessions?.scope === 'function' ? sessions.scope(id)
          : sessions?.scopeOf?.(ctx) === id ? ctx : null;
        // SciX can expose send on the active conversation adapter instead
        // of a DSH scope. Bind it only while this exact session is mounted.
        if (!scope && !sessions?.scope && (ctx.get?.('scix') || ctx.get?.('forge'))) {
          const mounted = (ctx.get?.('sidebarRight') || ctx.sidebarRight)?.mounted;
          const active = () => mounted?.getSnapshot?.() === id;
          const conversation = ctx.get?.('conversation') || ctx.conversation;
          if (!active() || typeof conversation?.send !== 'function') return null;
          return text => {
            if (!active()) throw new Error('Session changed');
            return conversation.send(text);
          };
        }
        if (!scope || (sessions.scopeOf && sessions.scopeOf(scope) !== id)) return null;
        const conversation = scope.get?.('conversation') || scope.conversation;
        if (typeof conversation?.send !== 'function') return null;
        return text => {
          const current = sessions.scope ? sessions.scope(id) : ctx;
          if (current !== scope || (sessions.scopeOf && sessions.scopeOf(current) !== id)) {
            throw new Error('Session changed');
          }
          return conversation.send(text);
        };
      } catch {
        return null;
      }
    }

    const sendingSessions = new Set();
    async function sendOnce(id, sender, text) {
      const message = text.trim();
      if (!id || !message || !sender || sendingSessions.has(id)) return 'unavailable';
      sendingSessions.add(id);
      try {
        const result = await sender(message);
        if (result === false || result?.ok === false || result?.kind === 'error') return 'failed';
        return 'sent';
      } catch {
        // A missing receipt does not mean the host rejected the message.
        // Do not retry, fill the composer or copy on an ambiguous result.
        return 'failed';
      } finally {
        sendingSessions.delete(id);
      }
    }

    function useSideMessages(props, projection, toast) {
      const { t, sessionId, inputActions } = props;
      const sender = props.senderFor?.(sessionId);
      const report = projection?.report;
      const revision = JSON.stringify([sessionId, projection?.rounds?.at(-1)?.round,
        projection?.boards?.at(-1)?.round, report?.round, report?.reviewVersion, report?.status]);
      const [draft, setDraft] = React.useState(null);
      const [pending, setPending] = React.useState(false);
      const [error, setError] = React.useState('');
      const owner = React.useRef(sessionId);
      owner.current = sessionId;
      React.useEffect(() => {
        setDraft(current => current && current.sessionId !== sessionId ? null : current);
        setError('');
      }, [sessionId]);
      const close = React.useCallback(() => {
        if (!pending) { setDraft(null); setError(''); }
      }, [pending]);

      function insert(text, done, kind) {
        dispatchSteerText(inputActions, text, ({ prefilled, copied }) => {
          if (owner.current !== sessionId) return;
          const key = kind === 'edit' ? ['toastPrefilledEdit', 'toastCopiedEdit']
            : kind === 'confirm' ? ['toastPrefilledConfirm', 'toastCopiedConfirm']
              : ['toastPrefilled', 'toastCopiedPrompt'];
          if (prefilled || copied) {
            toast(t(key[prefilled ? 0 : 1]));
            done?.();
            close();
          } else if (draft) setError(t('copyFailed'));
          else toast(t('copyFailed'));
        });
      }

      async function send(text, done) {
        if (pending || sendingSessions.has(sessionId)) return;
        setPending(true);
        setError('');
        const status = await sendOnce(sessionId, draft?.sessionId === sessionId ? draft.sender : sender, text);
        setPending(false);
        if (owner.current !== sessionId) return;
        if (status === 'sent') {
          setDraft(null);
          toast(t('sideSent'));
          done?.();
        } else if (draft) setError(t('sideFailed'));
        else toast(t('sideFailed'));
        return status;
      }

      function review(text, kind = '', done) {
        if (!sender) return insert(text, done, kind);
        setError('');
        setDraft({ text, kind, done, revision, sessionId, sender, prefix: kind === 'edit' ? text : '' });
      }

      // Keep the original approval text (including its version) intact. An
      // edit is a separate request and must include the user's instructions.
      const visible = draft && draft.sessionId === sessionId;
      const stale = visible && draft.revision !== revision;
      const locked = ['confirm', 'plan', 'retry'].includes(draft?.kind);
      const editing = draft?.kind === 'edit';
      const sheet = visible ? h(DialogSheet, {
        open: true, title: t(editing ? 'sideEdit' : 'sideReview'),
        closeLabel: t('closeSheet'), onClose: close,
      },
        editing ? h('div', { className: 'iprs-prompt-label' }, draft.prefix) : null,
        h('textarea', {
          className: 'iprs-inline-ta iprs-prompt-text', rows: locked ? 3 : editing ? 4 : 8,
          'aria-label': t(editing ? 'sideEdit' : 'sideReview'), readOnly: locked || pending,
          value: editing ? draft.text.slice(draft.prefix.length) : draft.text,
          placeholder: editing ? t('sideEditHint') : '',
          onChange: e => { setDraft({ ...draft, text: draft.prefix + e.target.value }); setError(''); },
        }),
        h('div', { className: 'iprs-prompt-label', role: 'status' },
          stale ? t('sideStale') : error || t('sideHint')),
        h('div', { className: 'iprs-inline-actions iprs-prompt-actions' },
          h('button', { className: 'iprs-foot-btn', type: 'button', onClick: close, disabled: pending }, t('cancel')),
          h('button', { className: 'iprs-foot-btn', type: 'button',
            disabled: stale || pending || !draft.text.trim(),
            onClick: () => insert(draft.text, draft.done, editing && draft.text === draft.prefix ? 'edit' : ''),
          }, t('stageInsertBtn')),
          h('button', { className: 'iprs-foot-btn is-primary', type: 'button',
            disabled: !sender || stale || pending || !draft.text.slice(draft.prefix.length).trim(),
            onClick: () => send(draft.text, draft.done),
          }, t(pending ? 'sideSending' : 'sideSend')))) : null;
      return { review, sheet, pending, send: sender ? send : null };
    }
