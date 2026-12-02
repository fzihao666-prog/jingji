import { isProject, type Project } from './projects.js';

// 仅用于识别旧合并列中的明确角色，新版位置号位列接受各项目的原始填写值。
const basketballRoles = /^(?:控球后卫|组织后卫|得分后卫|双能卫|小前锋|大前锋|中锋)$/;
const baseballRoles = /^(?:投手|捕手|接手|一垒手|二垒手|三垒手|游击手|左外野手|中外野手|右外野手|指定打击|指定打者)$/;
const teamRoles = /^(?:守门员|门将|前锋|中锋|边锋|后卫)$/;
const legacyRolesByProject: Partial<Record<Project, RegExp>> = {
  VOLLEYBALL: /^(?:主攻(?:手)?|副攻(?:手)?|二传(?:手)?|接应(?:二传)?|自由人|自由防守队员)$/,
  BEACH_VOLLEYBALL: /^(?:拦网手|防守队员|防守球员)$/,
  BASKETBALL: basketballRoles,
  BASKETBALL_3X3: basketballRoles,
  BASEBALL: baseballRoles,
  SOFTBALL: baseballRoles,
  FOOTBALL: /^(?:守门员|门将|前锋|中锋|边锋|中场|前腰|后腰|后卫|中后卫|边后卫|[左右](?:边锋|边前卫|边后卫|翼卫))$/,
  HANDBALL: /^(?:守门员|门将|中卫|边锋|[左右](?:边锋|后卫|边卫)|底线球员|线球员)$/,
  HOCKEY: teamRoles,
  WATER_POLO: teamRoles,
  RUGBY_SEVENS: /^(?:前锋|后卫|支柱|勾球队员|传锋|接锋|中锋|侧翼)$/,
  ROWING: /^(?:舵手|领桨|领桨手|首桨|首桨手)$/,
};

const explicitPositionNumber = /^(?:\d+\s*号(?:位)?|#\s*\d+|(?:球衣)?号码\s*:?\s*\d+)$/;

export function isLegacyAthletePosition(project: string, value: string) {
  const position = value.normalize('NFKC').trim();
  return explicitPositionNumber.test(position) ||
    (isProject(project) && legacyRolesByProject[project]?.test(position) === true);
}

export function athleteProfilePosition(project: string, eventItem: string, position: string) {
  if (!isLegacyAthletePosition(project, eventItem)) return { eventItem, position };
  // 旧合并列可能把位置写入小项。已有独立位置优先。
  return { eventItem: '', position: position.trim() ? position : eventItem.trim() };
}
