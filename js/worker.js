/* Chạy bộ tối ưu trong luồng nền để giao diện không bị đứng */
importScripts('optimizer.js');
self.onmessage = (e) => {
  let res;
  try {
    res = self.VRP.solve(e.data);
  } catch (err) {
    res = { ok: false, error: 'Lỗi khi tính: ' + err.message };
  }
  self.postMessage(res);
};
