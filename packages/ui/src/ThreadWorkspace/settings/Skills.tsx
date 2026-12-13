import { lazy, Suspense } from 'react';
import { skillsRoute } from '@/pages/constants.ts';
import { useSkillsView } from '@/SkillsView/hooks/useSkillsView.ts';
import { DeleteSkill } from '@/SkillsView/components/DeleteSkill.tsx';
import { SkillDocumentHeading } from '@/SkillsView/components/SkillDocumentHeading.tsx';
import { SkillEditor } from '@/SkillsView/components/SkillEditor/index.tsx';
import { skillEditorKey } from '@/SkillsView/helpers.ts';
import type { SkillsViewModel } from '@/SkillsView/types.ts';
import { SkillLibrary } from './SkillLibrary.tsx';
import type { WorkspaceProps } from './types.ts';
import './skills.css';

const Preview = lazy(() => import('@/components/MarkdownEditor/components/MarkdownPreview.tsx'));

const Skill = (model: SkillsViewModel) => {
  const { editing, starter, filter, selected } = model;
  if (editing) {
    const skill = typeof editing === 'string' ? null : editing;
    return (
      <SkillEditor
        key={skillEditorKey(editing, starter)}
        skill={skill}
        creator={skill ? model.creator(skill) : 'You'}
        importing={editing === 'import'}
        starter={editing === 'import' ? starter : null}
        roles={model.data.roles}
        initialRole={filter === 'all' || filter === 'shared' ? null : filter}
        action={model.action}
        working={model.working}
        registerLeave={model.registerLeave}
        onClose={model.closeEditor}
        onSaved={model.onSaved}
        onBack={() => model.setSelectedId(null)}
      />
    );
  }
  if (!selected || !model.showingDetail) return <SkillLibrary {...model} />;
  return (
    <>
      <SkillDocumentHeading {...model} />
      {selected.description && <p className="thread-pref-summary">{selected.description}</p>}
      <article className="thread-instructions" aria-label="Instructions">
        <Suspense fallback={<p>Opening instructions…</p>}>
          <Preview content={selected.content} />
        </Suspense>
      </article>
    </>
  );
};

export const Skills = (props: WorkspaceProps) => {
  const search = skillsRoute.useSearch();
  const navigate = skillsRoute.useNavigate();
  const change = (patch: Partial<typeof search>, replace = false) =>
    void navigate({ search: (previous) => ({ ...previous, ...patch }), replace });
  const model = useSkillsView({
    ...props,
    filter: search.filter ?? 'all',
    selectedId: search.skill,
    updatesOnly: Boolean(search.updates),
    reviewId: search.review ? search.skill : undefined,
    onSelect: (id) => change({ skill: id ?? undefined, review: undefined }),
    onReviewClose: () => change({ review: undefined }, true),
    onUpdatesOnly: () => change({ updates: search.updates ? undefined : true, review: undefined }),
    onFilter: (filter) =>
      change({
        filter: filter === 'all' ? undefined : filter,
        skill: undefined,
        review: undefined,
      }),
  });
  const mode = model.editing ? 'editing' : model.showingDetail ? 'reading' : 'library';
  return (
    <div className="thread-pref-scroll thread-skills" key={mode}>
      <div className="thread-pref-column">
        <Skill {...model} />
        <DeleteSkill {...model} />
      </div>
    </div>
  );
};
