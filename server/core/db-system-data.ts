import type { DatabaseSync } from 'node:sqlite';

/** 创建强度分区与动作字典，并只补入缺少的固定项。 */
export function initializeSystemData(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS intensity_zone_definitions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      zone_system TEXT NOT NULL,
      zone_code TEXT NOT NULL,
      zone_name TEXT,
      description TEXT,
      sort_order INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(zone_system, zone_code)
    );
    CREATE TABLE IF NOT EXISTS exercise_definitions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      exercise_code TEXT NOT NULL UNIQUE,
      exercise_name TEXT NOT NULL,
      category TEXT,
      default_unit TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);

  const insertIntensityZone = db.prepare(`
    INSERT OR IGNORE INTO intensity_zone_definitions (zone_system, zone_code, zone_name, description, sort_order)
    VALUES (?, ?, ?, ?, ?)
  `);
  for (const [system, zones] of Object.entries({
    ROWING_U: ['U3', 'U2', 'U1', 'AT', 'TPT', 'AN', 'ATP'],
    ROWING_UT: ['UT3', 'UT2', 'UT1', 'TR', 'AT', 'AN', 'REC'],
  })) {
    zones.forEach((code, index) =>
      insertIntensityZone.run(system, code, code, `${system} 强度分区`, index + 1)
    );
  }
  const upgrading = !db.prepare("SELECT 1 FROM pragma_table_info('exercise_definitions') WHERE name='parameters_json'").get();
  if (upgrading) db.exec(`ALTER TABLE exercise_definitions ADD COLUMN parameters_json TEXT NOT NULL DEFAULT '[]';
    ALTER TABLE exercise_definitions ADD COLUMN body_position TEXT NOT NULL DEFAULT '全身'`);
  db.exec(`CREATE TABLE IF NOT EXISTS exercise_name_history (
    exercise_code TEXT NOT NULL, name TEXT NOT NULL, PRIMARY KEY(exercise_code,name)
  )`);
  const insert = db.prepare(`INSERT INTO exercise_definitions(exercise_code,exercise_name,category,default_unit,body_position,parameters_json)
    VALUES(?,?,?,?,?,?) ON CONFLICT(exercise_code) DO NOTHING`);
  const correct = db.prepare(`UPDATE exercise_definitions SET category=?,default_unit=?,body_position=?,parameters_json=?
    WHERE exercise_code=? AND exercise_name=? AND category='力量训练' AND default_unit='kg'`);
  const strength = ['sets','reps','load'];
  const movement = ['sets','durationMin','distanceKm'];
  for (const [code,name,category,unit,position,parameters] of [
    ['SQUAT','深蹲','基础力量','kg','下肢',strength],
    ['BENCH_PULL','卧拉','基础力量','kg','上肢',strength],
    ['BENCH_PRESS','卧推','基础力量','kg','上肢',strength],
    ['DEADLIFT','硬拉','基础力量','kg','下肢',strength],
    ['LEG_PRESS','腿举','基础力量','kg','下肢',strength],
    ['PULL_UP','引体向上','基础力量','次','上肢',['sets','reps','load']],
    ['ROWING_ERG_FUNCTION','划船测功仪功能','代谢训练','km','全身',movement],
    ['CIRCUIT_STRENGTH_ENDURANCE','循环力量耐力','基础力量','次','全身',['sets','reps','durationMin']],
    ['RECOVERY_MOBILITY','拉伸再生组合','功能性体能','min','全身',['durationMin']],
    ['WATER_SPECIAL_ROWING','水上专项划行','专项力量','km','全身',movement],
    ['COORDINATION_TRAINING','综合协调训练','功能性体能','min','全身',['sets','durationMin']],
    ['RUN_INTERVAL','跑步间歇','代谢训练','km','下肢',movement],
    ['HIGH_PULL_SPEED','高拉速度力量','基础力量','kg','上肢',strength],
  ] as const) {
    const json = JSON.stringify(parameters);
    if (upgrading) correct.run(category,unit,position,json,code,name);
    insert.run(code,name,category,unit,position,json);
  }
}
