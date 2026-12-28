import {
  identity,
  supervisorName,
  type CoachIdentity,
  type CoachOrganization,
} from '../../shared/coach-organization';
import { useState } from 'react';
import { api } from '../api';

export function IdentityFields({
  entry,
  set,
  org,
  names,
}: {
  entry: CoachIdentity;
  set: (v: CoachIdentity) => void;
  org: CoachOrganization;
  names: string[];
}) {
  const leaders = org.entries.filter((c) => c.leader && c.name !== entry.name);
  const options = leaders.map((c) => <option key={c.name}>{c.name}</option>);
  const [query, search] = useState('');
  return (
    <>
      <label>
        身份
        <select
          value={entry.leader ? '负责人' : '教练'}
          onChange={(e) => set({ ...entry, leader: e.target.value === '负责人', supervisor: '' })}
        >
          <option value="教练">普通教练员</option>
          <option value="负责人">区域负责人</option>
        </select>
      </label>
      {!entry.leader && (
        <label>
          区域负责人
          <select
            value={entry.supervisor}
            onChange={(e) => set({ ...entry, supervisor: e.target.value })}
          >
            <option value="">未分配</option>
            {options}
          </select>
        </label>
      )}
      <label>
        负责区域
        <input
          value={entry.region}
          placeholder={identity(org.entries, entry.supervisor).region || '选填'}
          onChange={(e) => set({ ...entry, region: e.target.value })}
        />
      </label>
      <label>
        关联账号
        <input value={entry.account} onChange={(e) => set({ ...entry, account: e.target.value })} />
      </label>
      {entry.leader ? (
        <fieldset>
          <legend>下属教练员</legend>
          <input placeholder="搜索教练员" value={query} onChange={(e) => search(e.target.value)} />
          <div style={{ maxHeight: 160, overflow: 'auto' }}>
            {names
              .filter(
                (n) =>
                  n !== entry.name &&
                  n.includes(query) &&
                  (!identity(org.entries, n).leader || entry.members.includes(n))
              )
              .map((n) => (
                <label key={n} style={{ display: 'block' }}>
                  <input
                    style={{ width: 16, height: 16 }}
                    type="checkbox"
                    checked={entry.members.includes(n)}
                    onChange={(e) =>
                      set({
                        ...entry,
                        members: e.target.checked
                          ? [...entry.members, n]
                          : entry.members.filter((m) => m !== n),
                      })
                    }
                  />
                  {n}
                </label>
              ))}
          </div>
        </fieldset>
      ) : (
        entry.members.length > 0 && (
          <label>
            下属转交给
            <select
              value={entry.transfer}
              onChange={(e) => set({ ...entry, transfer: e.target.value })}
            >
              <option value="">暂时未分配</option>
              {options}
            </select>
          </label>
        )
      )}
    </>
  );
}

export function Organization({
  org,
  coaches,
  edit,
  manage,
}: {
  org: CoachOrganization;
  coaches: { displayName: string; username: string }[];
  edit: (name: string, leader?: boolean, parent?: string) => void;
  manage: boolean;
}) {
  const [query, search] = useState('');
  const [region, filter] = useState('');
  const entries = org.entries;
  const names = [...new Set([...entries.map((c) => c.name), ...coaches.map((c) => c.displayName)])];
  const row = (name: string, region: string) => {
    const item = identity(entries, name);
    return (
      <div
        key={name}
        style={{ display: 'flex', gap: 20, alignItems: 'center', padding: 12, flexWrap: 'wrap' }}
      >
        <strong>{name}</strong>
        <span>负责区域 {item.region || region || '—'}</span>
        <span>
          关联账号 {item.account || coaches.find((c) => c.displayName === name)?.username || '—'}
        </span>
        {manage && (
          <button className="secondary-button" onClick={() => edit(name)}>
            编辑
          </button>
        )}
      </div>
    );
  };
  return (
    <section className="coach-directory-card" style={{ padding: 18 }}>
      <div className="coach-create-fields">
        <input
          placeholder="搜索负责人或教练员"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        <select value={region} onChange={(e) => filter(e.target.value)}>
          <option value="">全部区域</option>
          {[...new Set(entries.map((c) => c.region).filter(Boolean))].map((r) => (
            <option key={r}>{r}</option>
          ))}
        </select>
      </div>
      {manage && (
        <button className="primary-button" onClick={() => edit('', true)}>
          添加负责人
        </button>
      )}
      {[...entries.filter((c) => c.leader), identity([], '')].map((c) => {
        const members = names.filter(
          (n) =>
            identity(entries, n).supervisor === c.name && (c.name || !identity(entries, n).leader)
        );
        const selected = members.filter(
          (n) =>
            (!region || (identity(entries, n).region || c.region) === region) &&
            (c.name.includes(query) || n.includes(query))
        );
        if (
          !selected.length &&
          (!c.name || !c.name.includes(query) || (region && region !== c.region))
        )
          return null;
        return (
          <details key={c.name + query + region} open={!!query || !!region}>
            <summary style={{ cursor: 'pointer', padding: 14, background: '#f2f7f7' }}>
              {c.name || '未分配'}　{c.region || '—'}　下属教练员 {members.length} 人
            </summary>
            {c.name && row(c.name, '')}
            {selected.map((n) => row(n, c.region))}
            {manage && c.name && (
              <button className="secondary-button" onClick={() => edit('', false, c.name)}>
                添加下属教练员
              </button>
            )}
          </details>
        );
      })}
    </section>
  );
}
