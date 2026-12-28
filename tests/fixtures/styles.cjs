// 以作者的操作建立风格并加入文章，供各测试复用。
const { createStyle, addMember, getStyle } = require('../../dist/services/profiles');
exports.join = (db, name, ...documents) => {
  const found = db.prepare("SELECT id FROM style_profiles WHERE language='zh-CN' AND name=?").get(name);
  const style = found ? getStyle(db, found.id) : createStyle(db, { name });
  for (const id of documents) addMember(db, style, id);
  return style.id;
};
