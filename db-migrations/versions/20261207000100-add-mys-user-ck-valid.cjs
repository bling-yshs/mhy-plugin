module.exports = {
  /** 为已有账号表添加凭据有效标识，已有账号默认有效；新安装由模型直接建立该列。
   * @param {import('sequelize').QueryInterface} queryInterface 数据库结构操作接口
   * @returns {Promise<void>} 迁移完成
   */
  async up(queryInterface) {
    const columns = await queryInterface.describeTable('MysUsers')
    if (columns.ck_valid) return
    await queryInterface.sequelize.query(
      'ALTER TABLE "MysUsers" ADD COLUMN "ck_valid" BOOLEAN NOT NULL DEFAULT 1',
    )
  },

  /** 删除凭据有效标识列。
   * @param {import('sequelize').QueryInterface} queryInterface 数据库结构操作接口
   * @returns {Promise<void>} 结构恢复完成
   */
  async down(queryInterface) {
    await queryInterface.sequelize.query('ALTER TABLE "MysUsers" DROP COLUMN "ck_valid"')
  },
}
