export const ACCEPTED_GAP = 20;

/**
 * Thu hẹp khoảng giữa mốc đã đo đạt và mốc đã đo không đạt bằng chia đôi.
 * `probe` trả true khi một mốc đạt đủ các lần thử. Dừng khi hai cận cách nhau
 * tối đa 20 học sinh, sau khi đã đo ít nhất một cận thật ở mỗi phía có thể có.
 * Hai giá trị 0 và max + 1 là cận giả: cần thử thêm gần biên để không trả 0
 * khi vẫn có mốc đạt, hoặc trả dưới max khi chính max vẫn đạt. Trả cả hai cận
 * để người chạy thấy độ chính xác của số học sinh đạt được in ra.
 */
export async function findPassingInterval(max, probe) {
  let passing = 0;
  let failing = max + 1;
  while (
    failing - passing > ACCEPTED_GAP ||
    (passing === 0 && failing > 1) ||
    (failing === max + 1 && passing < max)
  ) {
    const candidate =
      failing === max + 1 && failing - passing <= ACCEPTED_GAP
        ? max
        : Math.floor((passing + failing) / 2);
    if (await probe(candidate)) passing = candidate;
    else failing = candidate;
  }
  return { passing, failing };
}
