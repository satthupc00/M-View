// Tạo nội dung GitHub Release từ release-notes.json
const w = require('../release-notes.json');
const d = w.date ? w.date.split('-').reverse().join('/') : '';
const grp = (t, a) => (a && a.length ? `### ${t}\n${a.map(x => `- ${x}`).join('\n')}\n\n` : '');
process.stdout.write(
  `## M View v${w.version}${d ? ` · ${d}` : ''}\n\n` +
  grp('Mới', w.new) + grp('Cải thiện', w.improved) + grp('Sửa lỗi', w.fixed) +
  `### Cài đặt\nTải file **MonView-Setup-${w.version}.exe** bên dưới và chạy. Nếu đã cài bản trước, bấm nút kiểm tra cập nhật trong app.\n`
);
