/** 在事务中重建 SQLite 提醒表，按版本切换主键并复制订阅。
 * @param {import('sequelize').QueryInterface} queryInterface 数据库结构操作接口
 * @param {boolean} byGame 是否按用户和游戏分别保存订阅
 * @returns {Promise<void>} 迁移完成
 */
async function rebuild(queryInterface, byGame) {
  const db = queryInterface.sequelize
  const columns = await queryInterface.describeTable('CommissionReminderSettings')
  if (Boolean(columns.game) === byGame) return
  await db.transaction(async (transaction) => {
    await db.query(
      `CREATE TABLE "CommissionReminderSettings_new" (
        "bot_id" TEXT NOT NULL,
        "group_id" TEXT NOT NULL,
        "user_id" TEXT NOT NULL,
        ${byGame ? '"game" TEXT NOT NULL,' : ''}
        "last_success_at" TEXT NOT NULL DEFAULT '',
        "created_at" DATETIME NOT NULL,
        "updated_at" DATETIME NOT NULL,
        PRIMARY KEY ("user_id"${byGame ? ', "game"' : ''})
      )`,
      { transaction },
    )
    await db.query(
      `INSERT INTO "CommissionReminderSettings_new"
       SELECT "bot_id", "group_id", "user_id", ${byGame ? "'gs'," : ''}
              "last_success_at", "created_at", "updated_at"
       FROM "CommissionReminderSettings" ${byGame ? '' : `WHERE "game" = 'gs'`}`,
      { transaction },
    )
    await db.query('DROP TABLE "CommissionReminderSettings"', { transaction })
    await db.query(
      'ALTER TABLE "CommissionReminderSettings_new" RENAME TO "CommissionReminderSettings"',
      { transaction },
    )
  })
}

module.exports = {
  /** 将旧订阅归到原神。
   * @param {import('sequelize').QueryInterface} queryInterface 数据库结构操作接口
   * @returns {Promise<void>} 升级完成
   */
  up(queryInterface) {
    return rebuild(queryInterface, true)
  },

  /** 旧版本只支持原神，恢复原神订阅。
   * @param {import('sequelize').QueryInterface} queryInterface 数据库结构操作接口
   * @returns {Promise<void>} 回退完成
   */
  down(queryInterface) {
    return rebuild(queryInterface, false)
  },
}
