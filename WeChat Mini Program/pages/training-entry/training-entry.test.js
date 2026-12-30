import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

const pageSource = readFileSync(new URL('./training-entry.js', import.meta.url), 'utf8');
const ergResult = (() => {
  const module = { exports: {} };
  vm.runInNewContext(readFileSync(new URL('../../utils/erg-result.js', import.meta.url), 'utf8'), {
    module,
    exports: module.exports,
  });
  return module.exports;
})();

function emptyTrainingForm() {
  return JSON.parse(JSON.stringify({
    date: '2026-01-01', startTime: '', trainingType: '专项训练', intensityZone: 'U2', content: '',
    duration: '', distance: '', rpe: '5', averageHeartRate: '', maxHeartRate: '', averagePowerW: '', strokeRateSpm: '',
  }));
}
const templateSource = readFileSync(new URL('./training-entry.wxml', import.meta.url), 'utf8');

// 复用真实 form-draft，草稿键与暂存行为和线上一致。
const formDraft = (() => {
  const module = { exports: {} };
  vm.runInNewContext(readFileSync(new URL('../../utils/form-draft.js', import.meta.url), 'utf8'), {
    module,
    exports: module.exports,
    require() { throw new Error('未预期的依赖'); },
    Date,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Error,
    JSON,
  });
  return module.exports;
})();

function createDraftStorage() {
  const map = new Map();
  return {
    map,
    getStorageSync(key) { return map.has(key) ? map.get(key) : ''; },
    setStorageSync(key, value) { map.set(key, value); },
    removeStorageSync(key) { map.delete(key); },
  };
}

describe('训练填报页', () => {
  it('项目专项字段随活动切换，排球不预填赛艇强度和RPE', () => {
    const dictionary = { exports: {} };
    vm.runInNewContext(readFileSync(new URL('../../data/register-data.js', import.meta.url), 'utf8'), { module: dictionary });
    let definition;
    vm.runInNewContext(pageSource, {
      Page(value) { definition = value; },
      require(path) {
        if (path.includes('register-data')) return dictionary.exports;
        if (path.includes('utils/date')) return { todayBeijing: () => '2026-01-01' };
        if (path.includes('utils/erg-result')) return ergResult;
        if (path.includes('utils/erg-result')) return ergResult;
        return {};
      },
    });
    const page = { ...definition, data: JSON.parse(JSON.stringify(definition.data)), setData(values) { Object.assign(this.data, values); } };
    page.configureProject('VOLLEYBALL');
    expect(page.data.form.intensityZone).toBe('');
    expect(page.data.form.rpe).toBe('');
    expect(page.data.activityCodes).toContain('volleyball_technique');
    expect(page.data.activityCodes).not.toContain('on_water');
    page.configureProject('CYCLING_ROAD');
    expect(page.data.activityCodes).toContain('cycling');
  });
  it('加载失败后提供明确重试按钮，不自动重放写操作', () => {
    expect(pageSource).toContain('retryLoad()');
    expect(pageSource).toContain('this.loadPage()');
    expect(templateSource).toContain('bindtap="retryLoad"');
    // 重试只重发读请求，不自动重放 save/delete
    expect(pageSource).not.toContain('retrySave');
    expect(pageSource).not.toContain('retryDelete');
  });

  it('删除期间禁用目标删除按钮并忽略相同 ID 的后续请求', () => {
    expect(pageSource).toContain('deletingId');
    expect(pageSource).toContain('if (this.data.deletingId === id) return;');
    expect(templateSource).toContain('disabled="{{deletingId === item.id}}"');
  });

  it('重复点击删除只派发一次请求', () => {
    let definition;
    const calls = [];
    const wx = {
      ...createDraftStorage(),
      showModal({ success }) { success({ confirm: true }); },
      showToast() {},
      pageScrollTo() {},
    };
    const api = {
      deleteMyTrainingSession(id) {
        calls.push(id);
        return Promise.resolve({ message: '已删除' });
      },
      myTrainingSessions() { return Promise.resolve({ sessions: [] }); },
    };
    vm.runInNewContext(pageSource, {
      Page(value) { definition = value; },
      wx,
      require(path) {
        if (path.includes('services/api')) return api;
        if (path.includes('utils/context')) return { loadContext: () => Promise.resolve({ user: { role: 'ATL' } }) };
        if (path.includes('utils/date')) return { todayBeijing: () => '2026-01-01' };
        if (path.includes('utils/erg-result')) return ergResult;
        if (path.includes('utils/form-draft')) return formDraft;
        return {};
      },
      getApp() { return { globalData: {} }; },
    });
    const page = {
      ...definition,
      data: { ...definition.data, deletingId: 0, sessions: [{ id: 1, editable: true }], editId: 0 },
      setData(values) { Object.assign(this.data, values); },
      loadPage() { return Promise.resolve(); },
      cancelEdit() {},
    };
    // 同时触发两次删除（模拟重复点击）
    page.deleteSession({ currentTarget: { dataset: { id: 1 } } });
    page.deleteSession({ currentTarget: { dataset: { id: 1 } } });
    // 等待微任务完成后检查
    return Promise.resolve().then(() => {
      expect(calls.length).toBeLessThanOrEqual(1);
    });
  });

  it('教练代填走运动员级接口，本人填报仍走 me 接口', async () => {
    const calls = [];
    let definition;
    const api = {
      myTrainingSessions() { calls.push('my:list'); return Promise.resolve({ sessions: [] }); },
      athleteTrainingSessions(id) { calls.push(`athlete:list:${id}`); return Promise.resolve({ sessions: [] }); },
      createMyTrainingSession() { calls.push('my:create'); return Promise.resolve({ session: { id: 1 } }); },
      createAthleteTrainingSession(id) { calls.push(`athlete:create:${id}`); return Promise.resolve({ session: { id: 2 } }); },
    };
    vm.runInNewContext(pageSource, {
      Page(value) { definition = value; },
      wx: { ...createDraftStorage(), showToast() {}, pageScrollTo() {}, showModal({ success }) { success({ confirm: true }); } },
      require(path) {
        if (path.includes('services/api')) return api;
        if (path.includes('utils/form-draft')) return formDraft;
        if (path.includes('utils/context')) {
          return {
            loadContext: () => Promise.resolve({
              user: { role: 'SCC' },
              projectAthletes: [{ id: 7, name: '测试' }, { id: 8, name: '测试二' }],
              selectedAthleteId: 7,
            }),
          };
        }
        if (path.includes('utils/date')) return { todayBeijing: () => '2026-01-01' };
        if (path.includes('utils/erg-result')) return ergResult;
        if (path.includes('utils/erg-result')) return ergResult;
        return {};
      },
      getApp() { return { globalData: {} }; },
    });
    const page = {
      ...definition,
      data: JSON.parse(JSON.stringify(definition.data)),
      setData(values) { Object.assign(this.data, values); },
    };
    await page.loadPage();
    expect(calls).toContain('athlete:list:7');
    expect(page.data.isCoach).toBe(true);
    expect(page.data.athleteId).toBe(7);
    page.setData({ form: { ...page.data.form, content: '水上', duration: '90', rpe: '5' } });
    await page.save();
    expect(calls).toContain('athlete:create:7');
    expect(calls).not.toContain('my:create');
    expect(page.data.athleteOptions).toEqual(['测试', '测试二']);
  });

  it('进入页面发现未提交草稿时提示恢复，取消则丢弃草稿', async () => {
    const setup = ({ draft }) => {
      let definition;
      const modals = [];
      const storage = createDraftStorage();
      if (draft) {
        storage.setStorageSync(formDraft.draftKey('training-entry', 'me'), { savedAt: 1, data: draft });
      }
      const wx = {
        ...storage,
        showModal(options) { modals.push(options); },
        showToast() {},
        pageScrollTo() {},
      };
      vm.runInNewContext(pageSource, {
        Page(value) { definition = value; },
        wx,
        require(path) {
          if (path.includes('services/api')) return { myTrainingSessions: () => Promise.resolve({ sessions: [] }) };
          if (path.includes('utils/context')) return { loadContext: () => Promise.resolve({ user: { role: 'ATL' } }) };
          if (path.includes('utils/date')) return { todayBeijing: () => '2026-01-01' };
          if (path.includes('utils/erg-result')) return ergResult;
        if (path.includes('utils/erg-result')) return ergResult;
          if (path.includes('utils/form-draft')) return formDraft;
          return {};
        },
        getApp() { return { globalData: {} }; },
      });
      const page = {
        ...definition,
        data: JSON.parse(JSON.stringify(definition.data)),
        setData(values) { Object.assign(this.data, values); },
      };
      return { page, modals, storage };
    };

    const restored = setup({ draft: { ...emptyTrainingForm(), content: '草稿内容', duration: '60' } });
    await restored.page.loadPage();
    expect(restored.modals.length).toBe(1);
    restored.modals[0].success({ confirm: true });
    expect(restored.page.data.form.content).toBe('草稿内容');
    expect(restored.page.data.form.duration).toBe('60');

    const discarded = setup({ draft: { ...emptyTrainingForm(), content: '不要我', duration: '30' } });
    await discarded.page.loadPage();
    expect(discarded.modals.length).toBe(1);
    discarded.modals[0].success({ confirm: false });
    expect(discarded.page.data.form.content).toBe('');
    expect(formDraft.loadFormDraft(discarded.storage, 'training-entry', 'me')).toBe(null);
  });

  it('教练代填模板提供运动员选择器，本人模式不显示', () => {
    expect(templateSource).toContain('wx:if="{{isCoach}}"');
    expect(templateSource).toContain('bindchange="onAthleteChange"');
    expect(templateSource).toContain('bindtap="retryLoad"');
  });
});

function submissionPage(storage = createDraftStorage(), options = {}) {
  let definition;
  const calls = [];
  const app = { globalData: { user: { id: options.userId || 1, athleteId: options.athleteId || 1 } } };
  const wx = {
    ...storage,
    showToast() {},
    showModal({ success }) { success({ confirm: true }); },
  };
  const api = {
    async teamPlans() { return { plans: options.plans || [] }; },
    async createMyTrainingSession(form, key) {
      calls.push({ form: JSON.parse(JSON.stringify(form)), key });
      if (options.fail) throw new Error('模拟响应丢失');
      return { session: { id: 1 } };
    },
  };
  const submission = () => {
    const module = { exports: {} };
    vm.runInNewContext(readFileSync(new URL('../../utils/submission-key.js', import.meta.url), 'utf8'), {
      module, require: () => formDraft,
    });
    return module.exports;
  };
  vm.runInNewContext(pageSource, {
    Page(value) { definition = value; }, wx, getApp: () => app,
    require(path) {
      if (path.includes('services/api')) return api;
      if (path.includes('utils/form-draft')) return formDraft;
      if (path.includes('utils/submission-key')) return submission();
      if (path.includes('utils/date')) return { todayBeijing: () => '2026-01-01' };
      if (path.includes('utils/erg-result')) return ergResult;
      return {};
    },
  });
  const page = {
    ...definition,
    data: { ...JSON.parse(JSON.stringify(definition.data)), form: { ...emptyTrainingForm(), content: '水上训练', duration: '90' } },
    setData(values) { Object.assign(this.data, values); },
    loadPage() { return Promise.resolve(); },
  };
  return { page, calls, storage };
}

describe('训练填报请求编号', () => {
  it('响应丢失后重试复用同一请求编号', async () => {
    const { page, calls } = submissionPage(undefined, { fail: true });
    await page.save();
    await page.save();
    expect(calls).toHaveLength(2);
    expect(calls[0].key).toMatch(/^[A-Za-z0-9_-]{16,128}$/);
    expect(calls[1].key).toBe(calls[0].key);
  });

  it('页面重建并恢复草稿后仍复用原编号', async () => {
    const first = submissionPage(undefined, { fail: true });
    await first.page.save();
    const restored = submissionPage(first.storage, { fail: true });
    restored.page.data.form = emptyTrainingForm();
    restored.page.restoreDraft();
    expect(restored.page.data.form.content).toBe('水上训练');
    await restored.page.save();
    expect(restored.calls[0].key).toBe(first.calls[0].key);
  });

  it('修改内容及切换登录账号使用新的编号', async () => {
    const first = submissionPage(undefined, { fail: true });
    await first.page.save();
    first.page.data.form.content = '修改后的训练';
    await first.page.save();
    expect(first.calls[1].key).not.toBe(first.calls[0].key);
    const other = submissionPage(first.storage, { userId: 2, fail: true });
    other.page.data.form.content = '修改后的训练';
    await other.page.save();
    expect(other.calls[0].key).not.toBe(first.calls[1].key);
  });

  it('成功保存后新的相同内容填报使用新编号', async () => {
    const { page, calls } = submissionPage();
    const form = JSON.parse(JSON.stringify(page.data.form));
    await page.save();
    page.data.form = form;
    await page.save();
    expect(calls).toHaveLength(2);
    expect(calls[1].key).not.toBe(calls[0].key);
  });

  it('无法持久保存请求编号时不发送写请求', async () => {
    const storage = createDraftStorage();
    storage.setStorageSync = () => { throw new Error('模拟存储空间不足'); };
    const { page, calls } = submissionPage(storage);
    await page.save();
    expect(calls).toHaveLength(0);
    expect(page.data.error).toContain('存储');
  });

  it('请求编号通过请求头发送，不混入训练内容', () => {
    const calls = [];
    const module = { exports: {} };
    vm.runInNewContext(readFileSync(new URL('../../services/api.js', import.meta.url), 'utf8'), {
      module, require: () => ({ request(path, options) { calls.push({ path, options }); } }),
    });
    const form = { content: '水上训练' };
    module.exports.createMyTrainingSession(form, 'training-request-0001');
    expect(calls[0].options.header).toEqual({ 'Idempotency-Key': 'training-request-0001' });
    expect(calls[0].options.data).toEqual(form);
  });

  it('成功后即使旧草稿未清除也不会提示恢复成新填报', async () => {
    const storage = createDraftStorage();
    storage.removeStorageSync = () => { throw new Error('模拟草稿清理失败'); };
    const first = submissionPage(storage);
    await first.page.save();
    const restored = submissionPage(storage);
    restored.page.data.form = emptyTrainingForm();
    restored.page.restoreDraft();
    expect(restored.page.data.form.content).toBe('');
  });

  it('已保存但完成标记写入失败时保留原编号供安全重试', async () => {
    const storage = createDraftStorage();
    const originalWrite = storage.setStorageSync;
    let rejectCompleted = true;
    storage.setStorageSync = (key, value) => {
      if (value.completed && rejectCompleted) throw new Error('模拟存储故障');
      originalWrite(key, value);
    };
    const { page, calls } = submissionPage(storage);
    await page.save();
    expect(page.data.form.content).toBe('水上训练');
    rejectCompleted = false;
    await page.save();
    expect(calls).toHaveLength(2);
    expect(calls[1].key).toBe(calls[0].key);
  });
});


describe('已发布训练课填报入口', () => {
  it('个人差异仅带入任务信息，实际数值需重新填写，提交保留版本和课ID', async () => {
    const plan = { id: 10, title: '队伍计划', version: 2, status: 'archived', data: {
      sessions: [{ id: 'am', date: '2026-01-01', category: 'special', period: '上午', content: '队伍水上', durationMin: 90, distanceKm: 16 }],
      overrides: [{ athleteId: 1, sessionId: 'am', changes: { content: '减量水上', durationMin: 60 } }]
    } };
    const { page, calls } = submissionPage(undefined, { plans: [plan] });
    page._planRequest = { teamPlanId: 10, planSessionId: 'am' };
    await page.applyRequestedPlan();
    expect(page.data.form).toMatchObject({ teamPlanId: 10, planSessionId: 'am', content: '减量水上', duration: '', distance: '', rpe: '' });
    await page.saveAction({ ...page.data.form, duration: '60', rpe: '5' });
    expect(calls[0].form).toMatchObject({ teamPlanId: 10, planSessionId: 'am' });
  });
  it('草稿和已移除的训练课不能进入正式关联填报', async () => {
    const { page } = submissionPage(undefined, { plans: [{ id: 10, status: 'draft', data: { sessions: [], overrides: [] } }] });
    page._planRequest = { teamPlanId: 10, planSessionId: 'am' };
    await expect(page.applyRequestedPlan()).rejects.toThrow('训练课已变更');
  });
});

it('小程序拒绝水上或排球只填距离，骑行距离可提交',async()=>{
 const dictionary={exports:{}};vm.runInNewContext(readFileSync(new URL('../../data/register-data.js',import.meta.url),'utf8'),{module:dictionary});
 let definition;const toasts=[];let saves=0;
 vm.runInNewContext(pageSource,{Page(value){definition=value;},require(path){if(path.includes('register-data'))return dictionary.exports;if(path.includes('utils/date'))return {todayBeijing:()=> '2026-01-01'};if(path.includes('utils/erg-result'))return ergResult;return {};},wx:{showToast(value){toasts.push(value.title);}},getApp(){return {globalData:{user:{id:1}}};}});
 const page={...definition,data:JSON.parse(JSON.stringify(definition.data)),setData(values){Object.assign(this.data,values);},persistDraft(){},clearDraft(){},async loadPage(){},async saveAction(){saves++;return {};}};
 page.data.isCoach=true;
 for(const [project,activity] of [['ROWING','on_water'],['VOLLEYBALL','volleyball_technique'],['CYCLING_ROAD','cycling']]){page.configureProject(project);page.data.form={...page.data.form,content:'实际训练',duration:'',distance:'10',activityCode:activity};await page.save();}
 expect(saves).toBe(1);expect(toasts.filter(title=>title==='请填写有效训练时长')).toHaveLength(2);
});
