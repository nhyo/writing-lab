import { randomUUID } from 'node:crypto';
import { ModelRevisions } from './model-revisions';
import { transaction } from '../db/connection';
import { InputError, ensure, string, choice, rows, type Fields } from './common';
import { required } from './decisions';
import type { Documents } from './documents';
import { readCard, saveTask, task, tasks, type Task } from './tasks';
import { match, purposes, type Source } from './matching';
import { DeepSeek, type Provider, type Result } from './provider';
import { overhead, prepare, targetCard, maxInput, experiments, type Selection } from './manifest';
import { setLock } from './locks';
import { getVersion } from './common';
import { extract } from './extraction';
import { memberStates } from './profiles';

type Run = {
  id: string;
  purpose: string;
  revision: number;
  state: string;
  output: string | null;
  settings: string;
  usage: string | null;
  card: string;
};
type Ticket = { revision?: number; selection: Selection; expires: number; fingerprint: string };
// Models often miss the requested length, so the author is told how far off the draft is.
function drafted(body: string, target: number) {
  const size = [...body.replace(/\s/gu, '')].length;
  const off =
    size < target * 0.8
      ? '，明显偏短。可以补充提纲或事实后重新起草，也可以合并后用光标续写'
      : size > target * 1.2
        ? '，明显偏长'
        : '';
  return `首稿已保存，待作者核对。共 ${size} 字，目标 ${target} 字${off}`;
}
export class Writing {
  readonly revisions: ModelRevisions;
  private tickets = new Map<string, Ticket>();
  private pending = new Map<string, AbortController>();
  constructor(
    readonly docs: Documents,
    private provider: Provider = new DeepSeek(),
    // A long list of findings takes a model well over a minute to write.
    private timeout = 180000,
  ) {
    this.revisions = new ModelRevisions(docs, provider, timeout);
    this.db
      .prepare(
        "UPDATE writing_runs SET state='interrupted',summary='服务中断，未自动重试' WHERE state='running'",
      )
      .run();
  }
  get db() {
    return this.docs.db;
  }
  close() {
    this.revisions.close();
    for (const controller of this.pending.values()) controller.abort();
    this.tickets.clear();
  }
  list() {
    const { name, model, configured, baseUrl, thinking } = this.provider;
    return {
      tasks: tasks(this.db),
      provider: { name, model, configured, baseUrl, thinking },
      maxInput,
      experiments: experiments(this.provider),
    };
  }
  save(data: Fields) {
    return saveTask(this.db, data);
  }
  options(data: Fields) {
    const current = task(this.db, required(data.task));
    ensure(current.revision === data.revision, '任务已变化，请刷新');
    const purpose = choice(data.purpose, purposes);
    const card = targetCard(current.card, purpose, string(data.style));
    return {
      ...match(this.docs, card, purpose),
      style: card.style,
      overhead: overhead(purpose),
      members: card.style ? memberStates(this.db, card.style) : [],
    };
  }
  history(id: string) {
    const list = rows<Run>(
      this.db,
      `SELECT r.*,t.card,v.document_id FROM writing_runs r JOIN writing_tasks t ON r.task_id=t.id AND r.revision=t.revision
 LEFT JOIN document_versions v ON r.output=v.id WHERE r.task_id=? ORDER BY r.rowid DESC`,
      id,
    );
    return list.map((r) => ({
      ...r,
      card: readCard(this.db, r.card),
      settings: JSON.parse(r.settings),
      usage: r.usage ? JSON.parse(r.usage) : null,
      statistics: rows(
        this.db,
        'SELECT v.document_id,v.id version_id FROM writing_statistics m JOIN analysis_jobs j ON j.id=m.job_id JOIN document_versions v ON v.id=j.version_id WHERE m.run_id=? ORDER BY m.rowid',
        r.id,
      ),
      sources: rows(
        this.db,
        `SELECT w.*,v.document_id FROM writing_sources w LEFT JOIN document_versions v ON w.version_id=v.id WHERE w.run_id=? ORDER BY w.rowid`,
        r.id,
      ),
    }));
  }
  preview(data: Fields) {
    ensure(
      Array.isArray(data.keys) && data.keys.length <= 500 && typeof data.revision === 'number',
      '最多选择 500 项',
    );
    const selection = {
      task: required(data.task),
      revision: data.revision,
      purpose: choice(data.purpose, purposes),
      style: string(data.style),
      keys: data.keys.map((x) => string(x, '', 1000)),
      experiment: string(data.experiment),
      span: data.span,
    };
    const plan = prepare(this.docs, this.provider, selection);
    const now = Date.now();
    for (const [id, t] of this.tickets) if (t.expires <= now) this.tickets.delete(id);
    while (this.tickets.size >= 50) this.tickets.delete(this.tickets.keys().next().value!);
    const ticket = randomUUID();
    this.tickets.set(ticket, {
      revision: this.provider.revision,
      selection,
      expires: now + 10 * 60 * 1000,
      fingerprint: plan.fingerprint,
    });
    return {
      ticket,
      provider: this.provider.name,
      baseUrl: this.provider.baseUrl,
      configured: this.provider.configured,
      purpose: selection.purpose,
      request: plan.request,
      size: plan.size,
      condition: plan.condition,
      sources: plan.sources,
    };
  }
  cancel(id: string) {
    this.tickets.delete(id);
    this.pending.get(id)?.abort();
    return { ok: true };
  }
  private validate(t: Ticket) {
    ensure(t.revision === this.provider.revision, '模型设置已变化，请重新预览');
    const plan = prepare(this.docs, this.provider, t.selection);
    ensure(t.fingerprint === plan.fingerprint, '预览已失效，请重新核对来源');
    return plan;
  }
  private archive(id: string, t: Task, body: string, origin = 'ai') {
    ensure(body.trim() && body.length <= 100000 && !body.includes('\0'), '稿件为空或过长');
    const output = this.docs.create(
      { body, origin, language: 'zh-CN', genreId: t.card.genreId, title: t.card.topic },
      'history',
    );
    this.db.prepare('UPDATE writing_runs SET output=? WHERE id=?').run(output.version, id);
    return output;
  }
  manual(data: Fields) {
    return transaction(this.db, () => {
      const t = task(this.db, required(data.task));
      ensure(t.revision === data.revision, '任务已变化');
      const id = randomUUID(),
        condition = choice(data.condition ?? 'unknown', [
          'unknown',
          'plain',
          'example',
          'profile',
          'combined',
          'edited',
        ] as const);
      this.db
        .prepare(
          `INSERT INTO writing_runs(id,task_id,revision,purpose,condition,provider,model,state,settings,fingerprint,summary)
 VALUES(?,?,?,'import',?,'手动导入','','done','{}','','外部稿件')`,
        )
        .run(id, t.id, t.revision, condition);
      ensure(typeof data.body === 'string');
      const archived = this.archive(id, t, data.body, condition === 'unknown' ? 'unknown' : 'ai');
      if (data.anchors === true) {
        const base = getVersion(this.db, archived.version);
        const gaps = [...base.body.matchAll(/【补写】/g)];
        ensure(
          gaps.length > 0 && gaps.length <= 12 && base.body.replaceAll('【补写】', '').trim(),
          '请保留关键句，并插入 1 至 12 个【补写】',
        );
        let start = 0;
        for (const gap of gaps) {
          ensure(!start || gap.index! > start, '相邻空缺请合并');
          if (start < gap.index!) setLock(this.docs, base, { action: 'lock', start, end: gap.index });
          start = gap.index! + gap[0].length;
        }
        if (start < base.body.length)
          setLock(this.docs, base, { action: 'lock', start, end: base.body.length });
        this.db
          .prepare("UPDATE writing_runs SET settings=?,summary='关键句补写 · 锚点已锁定' WHERE id=?")
          .run(JSON.stringify({ workflow: 'anchors', gaps: gaps.length }), id);
      }
      return archived;
    });
  }
  private saveSource(id: string, s: Source, i: number) {
    this.db
      .prepare('INSERT INTO writing_sources VALUES(?,?,?,?,?,?,?,?,?)')
      .run(
        id,
        'S' + (i + 1),
        s.members ? 'statistics' : s.kind,
        s.version ?? null,
        s.segment ?? null,
        s.material ?? null,
        s.rule ?? null,
        s.rule ? s.revision! : null,
        s.preference ?? null,
      );
    if (s.members) {
      const add = this.db.prepare('INSERT INTO writing_statistics VALUES(?,?,?,?)');
      for (const m of s.members) add.run(id, 'S' + (i + 1), m.job, s.members.length);
    }
  }
  async send(data: Fields) {
    const id = required(data.ticket),
      t = this.tickets.get(id);
    ensure(t && t.expires > Date.now(), '预览过期或已使用，请重新预览');
    this.tickets.delete(id);
    ensure(data.confirm === true && data.purpose === t.selection.purpose, '本次外发未确认或用途不匹配');
    ensure(this.provider.configured, '尚未配置模型。可继续本地写作或导入稿件');
    const purpose = t.selection.purpose;
    const plan = transaction(this.db, () => {
      const p = this.validate(t);
      if (purpose !== 'draft')
        ensure(
          !this.db
            .prepare("SELECT 1 FROM writing_runs WHERE fingerprint=? AND state IN ('running','done')")
            .get(p.fingerprint),
          '这批原句已提交，避免重复提取',
        );
      const settings = {
        span: p.span,
        max_tokens: p.request.max_tokens,
        inputCharacters: p.size,
        sourceCount: p.sources.length,
        comparison: p.comparison,
        thinking: p.request.thinking?.type ?? 'default',
        baseUrl: this.provider.baseUrl,
        promptVersion: purpose === 'facts' ? 1 : 2,
        experiment: p.experiment,
        control: p.control,
        temperature: p.request.temperature,
        top_p: p.request.top_p,
      };
      this.db
        .prepare(
          `INSERT INTO writing_runs(id,task_id,revision,purpose,condition,provider,model,state,settings,fingerprint)
 VALUES(?,?,?,?,?,?,?,'running',?,?)`,
        )
        .run(
          id,
          p.current.id,
          p.current.revision,
          purpose,
          p.condition,
          this.provider.name,
          this.provider.model,
          JSON.stringify(settings),
          p.fingerprint,
        );
      p.sources.forEach((s, i) => this.saveSource(id, s, i));
      return p;
    });
    const controller = new AbortController();
    this.pending.set(id, controller);
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(this.timeout)]);
    try {
      const result: Result = await Promise.race([
        this.provider.complete(plan.request, signal, () => this.validate(t)),
        new Promise<never>((_, reject) =>
          signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
        ),
      ]);
      ensure(!signal.aborted);
      this.db
        .prepare('UPDATE writing_runs SET returned_model=?,usage=? WHERE id=?')
        .run(result.model, result.usage ? JSON.stringify(result.usage) : null, id);
      return transaction(this.db, () => {
        const active = this.validate(t);
        ensure(result.content.length <= 100000, '模型输出过长');
        const output = purpose === 'draft' ? this.archive(id, active.current, result.content) : null;
        const summary = output
          ? active.span ? '局部建议已保存，正文未改动' : drafted(result.content, active.current.card.length)
          : extract(
              this.docs,
              id,
              active.style,
              purpose as 'rules' | 'facts',
              active.sources,
              result.content,
            );
        this.db.prepare("UPDATE writing_runs SET state='done',summary=? WHERE id=?").run(summary, id);
        return { output, summary };
      });
    } catch (e) {
      const cancelled = controller.signal.aborted;
      const message = cancelled
        ? '请求已取消，已发出部分可能计费'
        : signal.aborted
          ? '模型请求超时，未自动重试'
          : e instanceof InputError
            ? e.message
            : '调用失败，未自动重试';
      this.db
        .prepare('UPDATE writing_runs SET state=?,summary=? WHERE id=?')
        .run(cancelled ? 'cancelled' : 'failed', message, id);
      throw new InputError(message);
    } finally {
      this.pending.delete(id);
    }
  }
}
