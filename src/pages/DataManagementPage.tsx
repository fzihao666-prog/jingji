import { useEffect, useRef, useState, type ReactNode } from 'react';
import { BookOpen, Dumbbell, GitMerge, Plus, RefreshCw, Ruler, Target } from 'lucide-react';
import { api } from '../api';
import { PageContainer, PageHeader } from '../components/PageLayout';
import { EvaluationStandardEditor } from '../components/EvaluationStandardEditor';
import { ProjectCatalogEditor } from '../components/ProjectCatalogEditor';
import { ProjectNameCatalogPanel } from '../components/ProjectNameCatalogPanel';
import { TestTemplatePanel } from '../components/TestTemplatePanel';
import {
  ManagementDetails,
  ManagementDrawer,
  ManagementStatus,
  ManagementTable,
  type ManagementRow,
} from '../components/DataManagementWorkspace';
import {
  AliasEditor,
  metricDomainLabel,
  directionLabels,
  ExerciseEditor,
  MetricEditor,
  sideLabels,
  type Alias,
} from '../components/DataManagementEditors';
import type { Project, ProjectTeam, User } from '../types';
import { exerciseParameters, type ExerciseDefinition } from '../../shared/exercise-catalog';
import {
  convertMeasurementUnit,
  measurementUnitGroups,
} from '../../shared/measurement-normalization';
import { projectLabel } from '../../shared/projects';
import { canonicalImportMetricCode } from '../../shared/data-import-template';
import type {
  ProjectCatalogField,
  ProjectNameCatalog,
  ProjectNameKind,
} from '../../shared/project-name-catalog';
import type {
  EvaluationStandard,
  ImportMappingIssue,
  MetricDefinition,
} from '../../shared/data-management';
import './DataImportPage.css';
import './DataManagementPage.css';

const modules = [
  { id: 'metrics', label: '指标库', icon: BookOpen },
  { id: 'exercises', label: '训练动作库', icon: Dumbbell },
  { id: 'standards', label: '评价标准', icon: Target },
  { id: 'mapping', label: '数据映射', icon: GitMerge },
  { id: 'validation', label: '单位与校验', icon: Ruler },
] as const;

type Module = (typeof modules)[number]['id'];
type Dictionary = Awaited<ReturnType<typeof api.dataManagementMetrics>>;
type Overlay =
  | { kind: 'metric'; item?: MetricDefinition; edit?: boolean }
  | { kind: 'exercise'; item?: ExerciseDefinition; edit?: boolean }
  | { kind: 'alias'; item?: Alias; metricCode?: string; field?: string; edit?: boolean }
  | { kind: 'standard'; item: EvaluationStandard; edit?: boolean }
  | {
      kind: 'project-field';
      name: string;
      type: ProjectNameKind;
      field: ProjectCatalogField;
      edit?: boolean;
    }
  | { kind: 'issue'; item: ImportMappingIssue }
  | { kind: 'rule'; title: string; fields: [string, ReactNode][] }
  | { kind: 'projects' | 'templates' };

function options(values: string[], format = (value: string) => value) {
  return [...new Set(values)]
    .sort((a, b) => format(a).localeCompare(format(b), 'zh-CN'))
    .map((value): [string, string] => [value, format(value)]);
}

const hasScope = (projects: string[]) => Boolean(projects.length && !projects.includes('*'));
const scopeLabel = (projects: string[]) =>
  hasScope(projects) ? projects.map(projectLabel).join('、') : '通用';
const aliasSource = (alias: Alias) =>
  alias.source || (alias.project || alias.protocol ? '按项目或协议' : '通用别名');
const activeFilters: [string, string][] = [
  ['active', '启用'],
  ['inactive', '停用'],
];
const activeKey = (value: number | boolean) => (value ? 'active' : 'inactive');
const formatRange = ({ minimum, maximum, unit }: MetricDefinition) =>
  minimum === null && maximum === null
    ? '未设置'
    : `${minimum ?? '不限'} ～ ${maximum ?? '不限'}${unit ? ` ${unit}` : ''}`;

const unitGroups = [...measurementUnitGroups()];
const conversionLabels: Record<string, string> = { mass: '质量', distance: '距离', time: '时间' };
const rules = [
  ['日期有效性', '日期须对应实际日历日期。统一日期只补空白，填写错误的日期需修正。'],
  [
    '空值与零值',
    '空值保留为缺测；实际填写的 0 作为数值参与对应指标的校验。必填项目缺值时提示错误。',
  ],
  ['有效范围', '超出建议复核范围时显示警告。可在指标详情中维护数值的下限和上限。'],
  [
    '重复数据',
    '批内相同业务记录若有冲突，须在集中审查确认。与已有记录重复时可按本次导入更新或跳过。',
  ],
] as const;

export function DataManagementPage({
  user,
  project,
  teamId,
}: {
  user: User;
  project: Project;
  teamId?: number | null;
}) {
  const [module, setModule] = useState<Module>('metrics');
  const [overlay, setOverlay] = useState<Overlay>();
  const [dictionary, setDictionary] = useState<Dictionary>();
  const [standards, setStandards] = useState<EvaluationStandard[]>();
  const [projectCatalog, setProjectCatalog] = useState<ProjectNameCatalog>();
  const [projectCatalogError, setProjectCatalogError] = useState('');
  const [teams, setTeams] = useState<ProjectTeam[]>();
  const [selectedTeam, setSelectedTeam] = useState('');
  const templateOpener = useRef<HTMLButtonElement>(null);
  const [teamRetry, setTeamRetry] = useState(0);
  const [catalogError, setCatalogError] = useState('');
  const [standardsError, setStandardsError] = useState('');
  const [teamsError, setTeamsError] = useState('');
  const [message, setMessage] = useState('');
  const [revision, setRevision] = useState(0);
  const editable = user.role === 'TD' || user.role === 'DMD';

  useEffect(() => {
    let cancelled = false;
    void api.dataManagementMetrics(project).then(
      (data) => {
        if (!cancelled) {
          setDictionary(data);
          setCatalogError('');
        }
      },
      (error) => {
        if (!cancelled)
          setCatalogError(error instanceof Error ? error.message : '指标字典加载失败。');
      }
    );
    void api.dataManagementStandards(project).then(
      (data) => {
        if (!cancelled) {
          setStandards(data.evaluations);
          setStandardsError('');
        }
      },
      (error) => {
        if (!cancelled)
          setStandardsError(error instanceof Error ? error.message : '评价标准加载失败。');
      }
    );
    return () => {
      cancelled = true;
    };
  }, [project, revision]);

  useEffect(() => {
    let cancelled = false;
    void api.adminTeams().then(
      (result) => {
        if (cancelled) return;
        const scoped = result.teams.filter((team) => team.project === project);
        setTeams(scoped);
        setSelectedTeam(scoped.find((team) => team.id === teamId)?.name ?? scoped[0]?.name ?? '');
        setTeamsError('');
      },
      () => {
        if (!cancelled) setTeamsError('队伍加载失败，请重试。');
      }
    );
    return () => {
      cancelled = true;
    };
  }, [project, teamId, teamRetry]);

  useEffect(() => {
    if (module !== 'mapping') return;
    const controller = new AbortController();
    void api.projectNameCatalog(controller.signal).then(
      (result) => {
        if (!controller.signal.aborted) {
          setProjectCatalog(result);
          setProjectCatalogError('');
        }
      },
      () => {
        if (!controller.signal.aborted) setProjectCatalogError('项目字段映射加载失败，请重试。');
      }
    );
    return () => controller.abort();
  }, [module, revision]);

  const metrics = dictionary?.metrics ?? [];
  const aliases = dictionary?.aliases ?? [];
  const exercises = dictionary?.exercises ?? [];
  const issues = dictionary?.mappingIssues ?? [];
  const domains = options(
    metrics.map((item) => item.domain),
    metricDomainLabel
  );
  const referencesByCode = new Map(Object.entries(dictionary?.references ?? {}));
  const exerciseReferencesByCode = new Map(Object.entries(dictionary?.exerciseReferences ?? {}));
  const metricsByCode = new Map(metrics.map((metric) => [metric.code, metric]));
  const aliasesByCode = new Map<string, Alias[]>();
  for (const alias of aliases) {
    const entries = aliasesByCode.get(alias.metricCode) ?? [];
    entries.push(alias);
    aliasesByCode.set(alias.metricCode, entries);
  }
  const standardsByCode = new Map<string, EvaluationStandard[]>();
  for (const standard of standards ?? []) {
    for (const code of new Set(standard.metrics.map(canonicalImportMetricCode))) {
      const entries = standardsByCode.get(code) ?? [];
      entries.push(standard);
      standardsByCode.set(code, entries);
    }
  }
  const metricNames = (codes: string[]) => [
    ...new Set(
      codes.map((code) => {
        const canonical = canonicalImportMetricCode(code);
        return metricsByCode.get(canonical)?.label ?? metricsByCode.get(code)?.label ?? code;
      })
    ),
  ];
  const close = () => setOverlay(undefined);
  const reload = () => setRevision((value) => value + 1);
  const saved = () => {
    setOverlay((current) => (current === overlay ? undefined : current));
    setMessage('已保存。');
    reload();
  };
  const switchModule = (next: Module) => {
    setModule(next);
    setMessage('');
  };
  const addButton = (label: string, open: () => void) =>
    editable && (
      <button className="primary-button" type="button" aria-haspopup="dialog" onClick={open}>
        <Plus size={16} aria-hidden="true" />
        {label}
      </button>
    );
  const editButton = (open: () => void, label = '编辑') =>
    editable && (
      <button className="primary-button" type="button" onClick={open}>
        {label}
      </button>
    );

  let columns: string[];
  let rows: ManagementRow[];
  let filters: Parameters<typeof ManagementTable>[0]['filters'];
  let actions: ReactNode;
  if (module === 'metrics') {
    columns = ['指标名称', '分类', '标准单位', '成绩方向', '适用项目', '业务引用', '状态'];
    filters = [
      { label: '分类', options: domains },
      {
        label: '适用项目',
        options: [
          ['common', '通用'],
          ...options(
            metrics.flatMap((item) => (hasScope(item.projects) ? item.projects : [])),
            projectLabel
          ),
        ],
      },
      { label: '状态', options: activeFilters },
    ];
    actions = (
      <>
        <button
          className="secondary-button"
          type="button"
          ref={templateOpener}
          aria-haspopup="dialog"
          onClick={() => setOverlay({ kind: 'templates' })}
        >
          测试模板
        </button>
        {addButton('新增指标', () => setOverlay({ kind: 'metric', edit: true }))}
      </>
    );
    rows = metrics.map((item) => {
      const refs = referencesByCode.get(item.code);
      const standardCount = standardsByCode.get(item.code)?.length ?? 0;
      const counts = [
        refs?.templates.length ? `${refs.templates.length} 模板` : '',
        refs?.measurements ? `${refs.measurements} 成绩` : '',
        standardCount ? `${standardCount} 标准` : '',
      ]
        .filter(Boolean)
        .join(' · ');
      return {
        key: item.code,
        cells: [
          <>
            {item.label}
            <small>{item.code}</small>
          </>,
          metricDomainLabel(item.domain),
          item.unit || '—',
          directionLabels[item.direction],
          scopeLabel(item.projects),
          counts || '—',
          <ManagementStatus value={Boolean(item.active)} />,
        ],
        searchable: [
          item.label,
          item.code,
          ...(aliasesByCode.get(item.code) ?? []).map((alias) => alias.alias),
        ],
        filters: [
          [item.domain],
          hasScope(item.projects) ? item.projects : ['common'],
          [activeKey(item.active)],
        ],
        open: () => setOverlay({ kind: 'metric', item }),
      };
    });
  } else if (module === 'exercises') {
    columns = ['动作名称', '分类', '主要训练部位', '记录参数', '动作别名', '状态'];
    filters = [
      { label: '分类', options: options(exercises.map((item) => item.category)) },
      { label: '状态', options: activeFilters },
    ];
    actions = addButton('新增动作', () => setOverlay({ kind: 'exercise', edit: true }));
    rows = exercises.map((item) => ({
      key: item.code,
      cells: [
        <>
          {item.name}
          <small>{item.code}</small>
        </>,
        item.category,
        item.bodyPosition,
        item.parameters.map((key) => exerciseParameters[key]).join('、') || '—',
        item.aliases?.join('、') || '—',
        <ManagementStatus value={item.active} />,
      ],
      searchable: [item.name, item.code, ...(item.aliases ?? [])],
      filters: [[item.category], [activeKey(item.active)]],
      open: () => setOverlay({ kind: 'exercise', item }),
    }));
  } else if (module === 'standards') {
    columns = ['标准名称', '标准类型', '适用对象', '参考值或规则', '使用状态'];
    filters = [
      { label: '标准类型', options: options((standards ?? []).map((item) => item.type)) },
      { label: '使用状态', options: options((standards ?? []).map((item) => item.status)) },
    ];
    rows = (standards ?? []).map((item) => {
      const names = metricNames(item.metrics);
      return {
        key: item.key,
        cells: [
          item.name,
          item.type,
          item.audience || '—',
          item.values.length > 1 ? `${item.values.length} 项` : item.values[0] || '—',
          <>
            <ManagementStatus value={item.status} />
            {item.review === '未审核草案' && <small>{item.review}</small>}
          </>,
        ],
        searchable: [item.name, ...names, item.audience, item.type, item.source, item.review ?? ''],
        filters: [[item.type], [item.status]],
        open: () => setOverlay({ kind: 'standard', item }),
      };
    });
  } else if (module === 'mapping') {
    columns = ['原始字段', '数据来源', '标准目标', '标准单位', '状态'];
    const projectRows = (projectCatalog?.settings ?? []).flatMap((setting) => {
      const source = `${setting.kind === 'test' ? '测试项目' : '训练项目'} · ${setting.name}`;
      return setting.fields.map((field) => ({
        key: JSON.stringify(['project', setting.kind, setting.name, field.source]),
        cells: [
          field.source,
          source,
          field.name,
          field.unit || '—',
          <ManagementStatus value="已配置" />,
        ],
        searchable: [field.source, field.name, source],
        filters: [[source], ['已配置']],
        open: () =>
          setOverlay({ kind: 'project-field', name: setting.name, type: setting.kind, field }),
      }));
    });
    filters = [
      {
        label: '数据来源',
        options: options([
          ...aliases.map(aliasSource),
          ...issues.map((item) => item.batch),
          ...projectRows.map((row) => row.searchable[2]),
        ]),
      },
      { label: '状态', options: options(['已匹配', '已配置', '待处理', '指标停用', '冲突']) },
    ];
    actions = (
      <>
        <button
          className="secondary-button"
          type="button"
          aria-haspopup="dialog"
          onClick={() => setOverlay({ kind: 'projects' })}
        >
          项目与名称映射
        </button>
        {addButton('新增映射', () => setOverlay({ kind: 'alias', edit: true }))}
      </>
    );
    rows = [
      ...aliases.map((item) => {
        const status = dictionary?.conflictingAliasIds.includes(item.id)
          ? '冲突'
          : metricsByCode.get(item.metricCode)?.active
            ? '已匹配'
            : '指标停用';
        return {
          key: `alias-${item.id}`,
          cells: [
            item.alias,
            aliasSource(item),
            item.canonicalLabel,
            item.unit || '—',
            <ManagementStatus value={status} />,
          ],
          searchable: [item.alias, item.canonicalLabel, item.metricCode, aliasSource(item)],
          filters: [[aliasSource(item)], [status]],
          open: () => setOverlay({ kind: 'alias', item }),
        };
      }),
      ...projectRows,
      ...issues.map((item, index) => ({
        key: `issue-${index}`,
        cells: [item.field, item.batch, '—', '—', <ManagementStatus value="待处理" />],
        searchable: [item.field, item.batch, item.sheet, item.message],
        filters: [[item.batch], ['待处理']],
        open: () => setOverlay({ kind: 'issue', item }),
      })),
    ];
  } else {
    columns = ['单位或规则', '类型', '适用范围'];
    filters = [{ label: '类型', options: options(['标准单位', '单位转换', '数据校验']) }];
    const metricsWithUnit = new Map<string, string[]>();
    for (const item of metrics) {
      if (!item.unit) continue;
      const names = metricsWithUnit.get(item.unit) ?? [];
      names.push(item.label);
      metricsWithUnit.set(item.unit, names);
    }
    rows = [
      ...[...metricsWithUnit]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([unit, names]) => ({
          key: `unit-${unit}`,
          cells: [unit, '标准单位', `${names.length} 项指标`],
          searchable: [unit, ...names],
          filters: [['标准单位']],
          open: () =>
            setOverlay({
              kind: 'rule',
              title: unit,
              fields: [['适用指标', names.join('、')]],
            }),
        })),
      ...unitGroups.map(([dimension, units]) => {
        const labels = conversionLabels[dimension] ?? dimension;
        const canonical = units.filter((value) =>
          ['kg', 'lb', 'm', 'km', 's', 'min'].includes(value)
        );
        const label = canonical.join(' ↔ ');
        return {
          key: dimension,
          cells: [label, '单位转换', labels],
          searchable: [label, ...units, labels],
          filters: [['单位转换']],
          open: () =>
            setOverlay({
              kind: 'rule',
              title: label,
              fields: [
                ['支持的单位写法', units.join('、')],
                [
                  '换算关系',
                  canonical.length === 2
                    ? `1 ${canonical[1]} = ${convertMeasurementUnit(1, canonical[1], canonical[0])} ${canonical[0]}`
                    : '同组单位可互换',
                ],
              ],
            }),
        };
      }),
      ...rules.map(([label, rule]) => ({
        key: label,
        cells: [label, '数据校验', 'Excel 导入'],
        searchable: [label, rule],
        filters: [['数据校验']],
        open: () => setOverlay({ kind: 'rule', title: label, fields: [['处理方式', rule]] }),
      })),
    ];
  }

  let drawer: { title: string; content: ReactNode } | undefined;
  if (overlay?.kind === 'metric') {
    const { item, edit } = overlay;
    const refs = item ? referencesByCode.get(item.code) : undefined;
    const metricAliases = item ? (aliasesByCode.get(item.code) ?? []) : [];
    const references = item ? (standardsByCode.get(item.code) ?? []) : [];
    drawer = {
      title: edit ? (item ? '编辑指标' : '新增指标') : (item?.label ?? ''),
      content: edit ? (
        <MetricEditor
          metric={item}
          project={project}
          domains={domains.map(([value]) => value)}
          close={close}
          onSaved={saved}
        />
      ) : (
        item && (
          <>
            <ManagementDetails
              title="基本定义"
              fields={[
                ['指标编码', item.code],
                ['分类', metricDomainLabel(item.domain)],
                ['标准单位', item.unit || '无单位'],
                ['适用项目', scopeLabel(item.projects)],
                ['状态', <ManagementStatus value={Boolean(item.active)} />],
              ]}
            />
            <ManagementDetails
              title="测试规则"
              fields={[
                [
                  '测试协议',
                  [item.protocol, item.protocolVersion && `版本 ${item.protocolVersion}`]
                    .filter(Boolean)
                    .join(' · ') || '未设置',
                ],
                ['成绩方向', directionLabels[item.direction]],
                ['数值类型', item.valueKind === 'time' ? '计时（秒）' : '数值'],
                ['有效范围', formatRange(item)],
                ['数值精度', '导入保留实测精度'],
              ]}
            />
            <ManagementDetails
              title="数据来源"
              fields={[
                [
                  '别名与映射',
                  metricAliases.length ? (
                    <ul>
                      {metricAliases.map((alias) => (
                        <li key={alias.id}>
                          <button
                            className="secondary-button"
                            type="button"
                            onClick={() => setOverlay({ kind: 'alias', item: alias })}
                          >
                            {alias.alias} · {aliasSource(alias)}
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    '暂无'
                  ),
                ],
              ]}
            />
            <ManagementDetails
              title={`业务引用 · ${projectLabel(project)}`}
              fields={[
                ['测试模板', refs?.templates.join('、') || '暂无'],
                ['授权范围内成绩', refs?.measurements ?? 0],
                [
                  '评价标准',
                  references.length ? (
                    <ul>
                      {references.map((standard) => (
                        <li key={standard.key}>
                          <button
                            className="secondary-button"
                            type="button"
                            onClick={() => setOverlay({ kind: 'standard', item: standard })}
                          >
                            {standard.name}
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    '暂无'
                  ),
                ],
              ]}
            />
            <div className="management-actions">
              {editButton(() => setOverlay({ ...overlay, edit: true }))}
              {editable && Boolean(item.active) && (
                <button
                  className="secondary-button"
                  type="button"
                  onClick={() =>
                    setOverlay({
                      kind: 'alias',
                      metricCode: item.code,
                      edit: true,
                    })
                  }
                >
                  新增别名
                </button>
              )}
            </div>
          </>
        )
      ),
    };
  } else if (overlay?.kind === 'exercise') {
    const { item, edit } = overlay;
    const refs = item ? exerciseReferencesByCode.get(item.code) : undefined;
    drawer = {
      title: edit ? (item ? '编辑动作' : '新增动作') : (item?.name ?? ''),
      content: edit ? (
        <ExerciseEditor exercise={item} close={close} onSaved={saved} />
      ) : (
        item && (
          <>
            <ManagementDetails
              title="动作定义"
              fields={[
                ['动作编码', item.code],
                ['分类', item.category],
                ['主要训练部位', item.bodyPosition],
                ['默认单位', item.unit || '无单位'],
                [
                  '记录参数',
                  item.parameters.map((key) => exerciseParameters[key]).join('、') || '未设置',
                ],
                ['别名', item.aliases?.join('、') || '暂无'],
                ['状态', <ManagementStatus value={item.active} />],
              ]}
            />
            <ManagementDetails
              title={`业务引用 · ${projectLabel(project)}`}
              fields={[
                ['授权范围内训练计划', refs?.plans ?? 0],
                ['授权范围内力量训练组次', refs?.sets ?? 0],
              ]}
            />
            {editButton(() => setOverlay({ ...overlay, edit: true }))}
          </>
        )
      ),
    };
  } else if (overlay?.kind === 'alias') {
    const { item, edit, metricCode, field } = overlay;
    drawer = {
      title: edit ? (item ? '编辑映射' : '新增映射') : (item?.alias ?? ''),
      content: edit ? (
        <AliasEditor
          alias={item}
          field={field}
          metricCode={metricCode}
          metrics={metrics}
          defaultProject={field ? project : undefined}
          close={close}
          onSaved={saved}
        />
      ) : (
        item && (
          <>
            <ManagementDetails
              title="映射定义"
              fields={[
                ['原始字段', item.alias],
                ['标准目标', item.canonicalLabel],
                ['标准单位', item.unit || '无单位'],
                ['表内来源值', item.source || '不限来源'],
                ['单位转换', '按 Excel 原单位和标准单位自动执行'],
                ['适用项目', item.project ? projectLabel(item.project) : '通用'],
                ['测试协议', item.protocol || '不限协议'],
                ['侧别', sideLabels[item.side] ?? item.side],
              ]}
            />
            {editButton(() => setOverlay({ ...overlay, edit: true }))}
          </>
        )
      ),
    };
  } else if (overlay?.kind === 'project-field') {
    const { field, name, type, edit } = overlay;
    const entry = projectCatalog?.projects.find((item) => item.name === name && item.kind === type);
    drawer = {
      title: edit ? `编辑项目 · ${name}` : field.source,
      content:
        edit && entry && projectCatalog ? (
          <ProjectCatalogEditor
            project={entry}
            catalog={projectCatalog}
            focusField={field.source}
            onClose={() => setOverlay({ ...overlay, edit: false })}
            onSaved={saved}
          />
        ) : (
          <>
            <ManagementDetails
              title="项目字段映射"
              fields={[
                ['配置来源', name],
                ['原始字段', field.source],
                ['标准字段', field.name],
                ['标准单位', field.unit || '无单位'],
                ['测试协议', field.protocol || '—'],
                ['版本', field.version || '—'],
              ]}
            />
            {entry && editButton(() => setOverlay({ ...overlay, edit: true }), '编辑项目字段')}
          </>
        ),
    };
  } else if (overlay?.kind === 'standard') {
    const { item, edit } = overlay;
    drawer = {
      title: edit ? `修改参考值 · ${item.name}` : item.name,
      content:
        edit && item.editableValue ? (
          <EvaluationStandardEditor
            reference={item.editableValue}
            project={project}
            close={() => setOverlay({ ...overlay, edit: false })}
            onSaved={saved}
          />
        ) : (
          <>
            <ManagementDetails
              title="用途与维护"
              fields={[
                ['使用状态', <ManagementStatus value={item.status} />],
                ['实际用途', item.purpose],
                ['数据来源', item.source || '—'],
                ...(item.review ? [['审核状态', item.review] as [string, string]] : []),
                ...(item.review === '未审核草案'
                  ? [
                      [
                        '草案说明',
                        '草案主要是系统初始化的估算基线，也可能是旧版保留的未审核记录。满足适用条件时可作参考展示，正式对标需要可靠来源和已生效的正式版本。',
                      ] as [string, string],
                    ]
                  : []),
                ['维护方式', item.maintenance],
              ]}
            />
            {item.editableValue && (
              <div className="management-actions">
                <button
                  className="primary-button"
                  type="button"
                  onClick={() => setOverlay({ ...overlay, edit: true })}
                >
                  修改参考值
                </button>
              </div>
            )}
            <ManagementDetails
              title="适用条件"
              fields={[
                ['标准类型', item.type],
                ['运动项目', projectLabel(project)],
                ['适用对象', item.audience || '—'],
                ['关联指标', metricNames(item.metrics).join('、') || '—'],
                ['测试协议', item.protocol || '—'],
                ...(item.validity ? [['有效期', item.validity] as [string, string]] : []),
              ]}
            />
            <ManagementDetails
              title={item.type === '测试评分阈值' ? '评分阈值' : '参考数值'}
              fields={[
                [
                  item.name,
                  item.values.length ? (
                    <ul>
                      {item.values.map((value, index) => (
                        <li key={index}>{value}</li>
                      ))}
                    </ul>
                  ) : (
                    '暂无'
                  ),
                ],
              ]}
            />
          </>
        ),
    };
  } else if (overlay?.kind === 'issue') {
    const { item } = overlay;
    drawer = {
      title: item.field,
      content: (
        <>
          <ManagementDetails
            title="待处理映射"
            fields={[
              ['导入文件', item.batch],
              ['Excel 位置', `${item.sheet}! ${item.address}`],
              ['校验结果', item.message],
            ]}
          />
          {editButton(
            () => setOverlay({ kind: 'alias', field: item.field, edit: true }),
            '添加指标映射'
          )}
        </>
      ),
    };
  } else if (overlay?.kind === 'rule') {
    drawer = {
      title: overlay.title,
      content: <ManagementDetails title="规则详情" fields={overlay.fields} />,
    };
  } else if (overlay?.kind === 'projects') {
    drawer = {
      title: '项目与名称映射',
      content: (
        <ProjectNameCatalogPanel editable={editable} revision={revision} onChanged={reload} />
      ),
    };
  } else if (overlay?.kind === 'templates' && !selectedTeam) {
    drawer = {
      title: '测试模板',
      content: teamsError ? (
        <>
          <p role="alert">{teamsError}</p>
          <button
            className="secondary-button"
            type="button"
            onClick={() => setTeamRetry((value) => value + 1)}
          >
            重试
          </button>
        </>
      ) : (
        <p role="status">{teams ? '当前项目没有可管理的队伍。' : '正在读取队伍…'}</p>
      ),
    };
  }

  const currentModule = modules.find((item) => item.id === module)!;
  const loadError =
    catalogError ||
    (module === 'standards' ? standardsError : module === 'mapping' ? projectCatalogError : '');
  const waiting = !dictionary || (module === 'standards' && !standards);
  return (
    <PageContainer className="data-management-page">
      <PageHeader
        title="指标与标准"
        supportingContent="维护测试指标、训练动作、评价规则和导入映射。"
        actions={
          <button className="secondary-button" type="button" onClick={reload}>
            <RefreshCw size={16} aria-hidden="true" />
            刷新
          </button>
        }
      />
      <dl className="management-summary">
        <div>
          <dt>标准指标</dt>
          <dd>{dictionary ? metrics.length : '—'}</dd>
        </div>
        <div>
          <dt>训练动作</dt>
          <dd>{dictionary ? exercises.length : '—'}</dd>
        </div>
        <div>
          <dt>评价标准</dt>
          <dd>{standards?.length ?? '—'}</dd>
        </div>
        <div>
          <dt>待处理映射与单位异常</dt>
          <dd>{dictionary ? issues.length + dictionary.conflictingAliasIds.length : '—'}</dd>
        </div>
      </dl>
      <nav className="management-nav" aria-label="数据标准模块">
        {modules.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            aria-current={module === id ? 'true' : undefined}
            onClick={() => switchModule(id)}
          >
            <Icon size={17} aria-hidden="true" />
            {label}
          </button>
        ))}
      </nav>
      <div role="status">{message}</div>
      {loadError && (
        <div className="management-notice" role="alert">
          {loadError}
          <button className="secondary-button" type="button" onClick={reload}>
            重试
          </button>
        </div>
      )}
      {waiting ? (
        !loadError && (
          <p className="management-notice" role="status">
            正在加载{currentModule.label}…
          </p>
        )
      ) : (
        <ManagementTable
          key={module}
          title={currentModule.label}
          columns={columns}
          rows={rows}
          filters={filters}
          actions={actions}
        />
      )}
      {drawer && (
        <ManagementDrawer title={drawer.title} close={close} wide={overlay?.kind === 'projects'}>
          {drawer.content}
        </ManagementDrawer>
      )}
      {overlay?.kind === 'templates' && selectedTeam && (
        <TestTemplatePanel
          key={selectedTeam}
          project={project}
          team={selectedTeam}
          teamPicker={
            teams && teams.length > 1 ? (
              <label className="management-template-team">
                队伍
                <select
                  value={selectedTeam}
                  onChange={(event) => setSelectedTeam(event.target.value)}
                >
                  {teams.map((team) => (
                    <option key={team.id} value={team.name}>
                      {team.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : undefined
          }
          onClose={() => {
            close();
            reload();
            requestAnimationFrame(() => templateOpener.current?.focus());
          }}
        />
      )}
    </PageContainer>
  );
}
