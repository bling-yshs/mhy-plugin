import {
  Sequelize,
  DataTypes,
  Model,
  type ModelAttributes,
  type Transaction,
  type Options,
} from 'sequelize'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { migrateDatabase } from './migrations.js'
import type { Game, SignGame } from '../types/api.js'

// 测试可显式指定数据库，正常启动沿用云崽配置。
const configUrl = new URL('../../../../lib/config/config.js', import.meta.url)
const options: Options = process.env.MHY_DATABASE_PATH
  ? { dialect: 'sqlite', storage: process.env.MHY_DATABASE_PATH, logging: false }
  : (await import(configUrl.href)).default.db
if (options.dialect === 'sqlite' && options.storage !== ':memory:')
  await mkdir(path.dirname(options.storage!), { recursive: true })
export const sequelize = new Sequelize(options)
type Uids = Partial<Record<'gs' | 'sr' | 'zzz', string[]>>
type GameItem = { uid: string; type: string }
type Games = Record<string, { uid: string; data: Record<string, GameItem> }>
type LegacyAccount = {
  ck: string
  device: string
  type: string
  ltuid: string | number
  uids: Uids
  db?: object
}
const games = ['gs', 'sr', 'zzz'] as const

/** 读取兼容表内的 JSON。
 * @param raw 数据库值
 * @param fallback 无效值的默认结果
 * @returns 解析结果
 */
function parse<T>(raw: string | null | undefined, fallback: T): T {
  try {
    return JSON.parse(String(raw)) ?? fallback
  } catch {
    return fallback
  }
}

export class BaseModel extends Model {
  static Types = DataTypes
  static COLUMNS: ModelAttributes
  /** 初始化保持旧表名的模型。
   * @param model 模型类
   * @param columns 列定义
   * @returns 无返回值
   */
  static initDB(model: typeof BaseModel, columns: ModelAttributes): void {
    model.init(columns, { sequelize, tableName: model.name.replace(/DB$/, 's') })
    model.COLUMNS = columns
  }
}

export class MysUserDB extends BaseModel {
  declare ltuid: number
  declare ck: string
  declare type: string
  declare device: string
  declare stoken: string | null
  declare mid: string | null
  declare login_device: string | null
  declare bound_device: string | null
  /** 凭据是否可用；SToken 确认无法兑换新 CK 时为 false，重新登录或刷新成功后恢复。 */
  declare ck_valid: boolean
  declare uids: Uids
  /** 查找账号或创建未持久化对象。
   * @param ltuid 米游社账号
   * @param create 是否创建对象
   * @returns 模型或 false
   */
  static async find(ltuid = '', create = false): Promise<MysUserDB | false> {
    return (await this.findByPk(ltuid)) || (create ? this.build({ ltuid }) : false)
  }
  /** 保存旧模型的兼容字段，保留独立凭据。
   * @param mys 原神账号对象
   * @returns 保存结果
   */
  async saveDB(mys: LegacyAccount): Promise<void | false> {
    if (!mys.ck || !mys.device || !mys.db) return false
    // 旧模型保存不一定是换绑 CK，只有 CK 变化时才恢复有效标识。
    const ck_valid = this.ck === mys.ck ? this.ck_valid : true
    this.set({ ck: mys.ck, type: mys.type, device: mys.device, uids: mys.uids, ck_valid })
    await this.save({ fields: ['ltuid', 'ck', 'type', 'device', 'uids', 'ck_valid'] })
  }
}

export class UserDB extends BaseModel {
  declare id: string
  declare ltuids: string
  declare games: Games
  /** 查找旧用户模型。
   * @param id 用户 ID
   * @param type 用户平台
   * @returns 持久化或新建模型
   */
  static async find(id: string, type = 'qq'): Promise<UserDB> {
    id = type === 'qq' ? String(id) : type + id
    return (await this.findByPk(id)) || this.build({ id, type })
  }
  /** 保存旧用户对象的关联和游戏选择。
   * @param user 原神用户对象
   * @returns 保存完成
   */
  async saveDB(user: {
    mysUsers: Record<string, LegacyAccount | false>
    _games: Games
  }): Promise<void> {
    const ltuids = Object.values(user.mysUsers)
      .filter((m): m is LegacyAccount => !!m && !!m.ck && !!m.ltuid)
      .map((m) => m.ltuid)
    const data: Games = {}
    for (const [game, ds] of Object.entries(user._games)) {
      data[game] = {
        uid: ds.uid,
        data: Object.fromEntries(
          Object.entries(ds.data).map(([uid, item]) => [uid, { uid: item.uid, type: item.type }]),
        ),
      }
    }
    this.set({ ltuids: ltuids.join(','), games: data })
    await this.save({ fields: ['id', 'type', 'ltuids', 'games'] })
  }
}
export class UserGameDB extends BaseModel {}

export class CommissionReminderSettingDB extends Model {
  declare bot_id: string
  declare group_id: string
  declare user_id: string
  declare game: Game
  declare uid: string
  declare last_success_at: string
}
CommissionReminderSettingDB.init(
  {
    bot_id: { type: DataTypes.TEXT, allowNull: false },
    group_id: { type: DataTypes.TEXT, allowNull: false },
    user_id: { type: DataTypes.TEXT, allowNull: false, primaryKey: true },
    game: { type: DataTypes.TEXT, allowNull: false, primaryKey: true },
    uid: { type: DataTypes.TEXT, allowNull: false, primaryKey: true },
    last_success_at: {
      type: DataTypes.TEXT,
      allowNull: false,
      defaultValue: '',
    },
  },
  {
    sequelize,
    tableName: 'CommissionReminderSettings',
    createdAt: 'created_at',
    updatedAt: 'updated_at',
  },
)

export class AutoSignSettingDB extends Model {
  declare ltuid: string
  declare game: SignGame
  declare enabled: boolean
}
export class SignRecordDB extends Model {
  declare ltuid: string
  declare game: SignGame
  declare region: string
  declare uid: string
  declare sign_date: string
  declare status: 'running' | 'success' | 'already_signed' | 'failed'
  declare result: string | null
}
AutoSignSettingDB.init(
  {
    ltuid: { type: DataTypes.TEXT, primaryKey: true },
    game: { type: DataTypes.TEXT, primaryKey: true },
    enabled: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  },
  { sequelize, tableName: 'AutoSignSettings', createdAt: 'created_at', updatedAt: 'updated_at' },
)
SignRecordDB.init(
  {
    game: { type: DataTypes.TEXT, primaryKey: true },
    region: { type: DataTypes.TEXT, primaryKey: true },
    uid: { type: DataTypes.TEXT, primaryKey: true },
    sign_date: { type: DataTypes.TEXT, primaryKey: true },
    ltuid: { type: DataTypes.TEXT, allowNull: false },
    status: { type: DataTypes.TEXT, allowNull: false },
    result: DataTypes.TEXT,
  },
  { sequelize, tableName: 'SignRecords', createdAt: 'created_at', updatedAt: 'updated_at' },
)

BaseModel.initDB(MysUserDB, {
  ltuid: { type: DataTypes.INTEGER, primaryKey: true },
  type: { type: DataTypes.STRING, defaultValue: 'mys' },
  ck: DataTypes.STRING,
  device: DataTypes.STRING,
  stoken: DataTypes.TEXT,
  mid: DataTypes.STRING,
  login_device: DataTypes.TEXT,
  bound_device: DataTypes.TEXT,
  ck_valid: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
  uids: {
    type: DataTypes.STRING,
    /** 获取账号游戏 UID。
     * @returns UID 映射
     */
    get() {
      return parse(this.getDataValue('uids'), {})
    },
    /** 保存账号游戏 UID。
     * @param value UID 映射
     * @returns 无返回值
     */
    set(value: Uids) {
      this.setDataValue('uids', JSON.stringify(value))
    },
  },
})
BaseModel.initDB(UserDB, {
  id: { type: DataTypes.STRING, primaryKey: true, autoIncrement: false },
  type: { type: DataTypes.STRING, defaultValue: 'qq' },
  name: DataTypes.STRING,
  face: DataTypes.STRING,
  ltuids: DataTypes.STRING,
  data: DataTypes.STRING,
  games: {
    type: DataTypes.STRING,
    /** 获取旧游戏选择格式。
     * @returns 三游戏数据
     */
    get() {
      const data = parse<Games>(this.getDataValue('games'), {})
      return Object.fromEntries(
        games.map((game) => [game, { uid: data[game]?.uid || '', data: data[game]?.data || {} }]),
      )
    },
    /** 保存游戏选择。
     * @param value 游戏数据
     * @returns 无返回值
     */
    set(value: Games) {
      this.setDataValue('games', JSON.stringify(value))
    },
  },
})
BaseModel.initDB(UserGameDB, {
  userId: DataTypes.STRING,
  game: DataTypes.STRING,
  uid: DataTypes.STRING,
  data: {
    type: DataTypes.STRING,
    /** 读取旧游戏条目映射。
     * @returns UID 映射
     */
    get() {
      return Object.fromEntries(
        Object.values(parse<GameItem[]>(this.getDataValue('data'), []))
          .filter((item) => item?.uid)
          .map((item) => [item.uid, item]),
      )
    },
    /** 保存旧游戏条目列表。
     * @param value 条目映射
     * @returns 无返回值
     */
    set(value: Record<string, GameItem>) {
      this.setDataValue('data', JSON.stringify(Object.values(value)))
    },
  },
})

// 创建缺失的表，然后完成已有表迁移，再提供数据库给插件业务。
await MysUserDB.sync()
await UserDB.sync()
await UserGameDB.sync()
await CommissionReminderSettingDB.sync()
await AutoSignSettingDB.sync()
await SignRecordDB.sync()
if (options.dialect === 'sqlite' && options.storage !== ':memory:')
  await migrateDatabase(sequelize, options.storage!, 'db:migrate')

let writeQueue: Promise<void> = Promise.resolve()
/** 串行化本插件 SQLite 写事务。
 * @param work 事务内操作
 * @returns 事务结果
 */
export function writeTransaction<T>(work: (transaction: Transaction) => Promise<T>): Promise<T> {
  const result = writeQueue.then(() => sequelize.transaction(work))
  writeQueue = result.then(
    () => {},
    () => {},
  )
  return result
}
