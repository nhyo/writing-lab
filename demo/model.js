// Stands in for the model. It never writes anything new: every reply is a prepared text or an edit from
// a fixed list, and a request it has nothing for is refused with an explanation.
((root) => {
  root.presetModel = (content) => {
    const { model, tasks, rules, facts, polish, trims } = content;
    const fail = (text) => {
      throw Error(text);
    };
    const first = (s) => s.charAt(0).toUpperCase() + s.slice(1);
    function reword(text) {
      let out = text;
      for (const [a, b] of polish) out = out.replaceAll(a, b);
      for (const [a, b] of trims)
        for (let i = out.indexOf(a); i !== -1; i = out.indexOf(a, i)) {
          const rest = out.slice(i + a.length);
          out = out.slice(0, i) + b + (b ? rest : first(rest));
          i += b.length;
        }
      return out === text ? fail(model.noPolish) : out;
    }
    const pick = (list, slots) =>
      list.flatMap((q) => {
        const found = slots.find((s) => s.text === q);
        return found ? [found] : [];
      });
    function analyse(slots, system) {
      const items = system.includes('"habit"')
        ? rules.flatMap(({ topic, statement, advice, habit, support, counter = [] }) => {
            const [yes, no] = [pick(support, slots), pick(counter, slots)];
            const mark = (verdict) => ({ slot, text }) => ({ slot, quote: text, verdict });
            const evidence = [...yes.map(mark('support')), ...no.map(mark('counter'))];
            return yes.length ? [{ topic, statement, advice, ...(habit ? { habit } : {}), evidence }] : [];
          })
        : facts.flatMap(({ quote, statement, owner }) =>
            pick([quote], slots).map(({ slot }) => ({ statement, owner, evidence: [{ slot, quote }] })),
          );
      return items.length ? JSON.stringify({ items }) : fail(model.noRules);
    }
    function write(payload) {
      // Key names differ between the two languages, the order does not.
      const values = Object.values(payload);
      const [card] = values;
      const [, advice, examples] = values.slice(-3);
      const task = tasks.find((t) => t.topic === card.topic);
      if (values.length === 5) {
        const passage = values[1];
        const continues = Object.keys(payload)[1] === model.before;
        if (!continues) return reword(passage);
        if (!task || passage.includes(task.cont.slice(0, 12))) fail(model.noPolish);
        return (passage.endsWith('\n') ? '' : '\n\n') + task.cont;
      }
      if (!task) fail(model.noDraft);
      return advice.length || examples.length ? task.styled : task.plain;
    }
    return {
      ...model,
      url: '',
      delay: 1400,
      reply({ messages: [system, user] }) {
        const payload = JSON.parse(user.content);
        if (Array.isArray(payload)) return analyse(payload, system.content);
        if (payload.slots)
          return JSON.stringify({ edits: payload.slots.map(({ id, text }) => ({ id, text: reword(text) })) });
        return write(payload);
      },
      // The reply an outside tool would return for the exported "distil" document.
      distil(document) {
        const items = rules.flatMap(({ topic, statement, advice, support, counter = [] }) => {
          const yes = support.filter((q) => document.includes(q));
          return yes.length ? [{ topic, statement, advice, support: yes, counter: counter.filter((q) => document.includes(q)) }] : [];
        });
        return items.length ? JSON.stringify({ items }, null, 2) : '';
      },
    };
  };
})(globalThis);
