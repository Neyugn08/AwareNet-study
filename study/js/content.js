// All participant-facing text and stimulus lists (Vietnamese). Item answers are NOT scored here: the
// analysis script scores from items.json. The trick key per quiz item is only used to build that
// item's "which trick?" options (the item's own trick + 3 others + "Không chắc").

window.STUDY_CONTENT = {
  // ---------- staged browsing (items.json -> browsing; proposal 4 step 4) ----------
  // url: shown in the simulated address bar (fictional; [CHECK] none is a real site before launch).
  // q: one question about the PAGE (attention to the page, not to the message). Never about the
  // trick itself, so the question does not point any arm at the cue the card explains.
  // Options are shown in a per-participant shuffled order (stored as `order`); `choice` is the index in
  // `options` below. Distractors appear nowhere else in the pages, quiz items or GFM (revised 13/12
  // after the pilot: p1 4/13, p2 5/13 correct; p3/p4 shared names, p6 distractors were on the page).
  pages: [
    {
      id: 'p1', file: 'pages/p1_bonus.html', flagged: true, card: 'bonus_wagering',
      url: 'hoangkim99.bet/khuyen-mai/thuong-chao-mung',
      q: { text: 'Theo trang này, tiền thưởng tối đa là bao nhiêu?', options: ['8.000.000 VND', '20.000.000 VND', '30.000.000 VND', '50.000.000 VND'], answer: 1 }
    },
    {
      id: 'p2', file: 'pages/p2_news.html', flagged: false, card: null,
      url: 'tintucngay.vn/khoa-hoc/tau-cho-hang-chay-dien',
      q: { text: 'Theo bài báo, con tàu đang đi từ đâu tới đâu?', options: ['Từ Hàn Quốc tới Đan Mạch', 'Từ Trung Quốc tới Na Uy', 'Từ Nhật Bản tới Thụy Điển', 'Từ Singapore tới Hà Lan'], answer: 1 }
    },
    {
      id: 'p3', file: 'pages/p3_slot.html', flagged: true, card: 'losses_disguised_as_wins',
      url: 'vuontraicayvang.club/sanh-no-hu',
      q: { text: 'Trò chơi trên trang này có tên là gì?', options: ['Vườn Hoa Bạc', 'Vườn Trái Cây Vàng', 'Mùa Lúa Chín', 'Biển Ngọc Trai'], answer: 1 }
    },
    {
      id: 'p4', file: 'pages/p4_social_casino.html', flagged: true, card: 'social_casino',
      url: 'vuaxuvang.vn/choi-ngay',
      q: { text: 'Trang này giới thiệu trò chơi nào?', options: ['Nữ Hoàng Xu Bạc', 'Đế Chế Xu', 'Vua Xu Vàng', 'Thế Giới Xu Vui'], answer: 2 }
    },
    {
      id: 'p5', file: 'pages/p5_shopping.html', flagged: false, card: null,
      url: 'cholonmall.vn/tai-nghe-song-am-max-2',
      q: { text: 'Sản phẩm được bán trên trang này là gì?', options: ['Loa bluetooth', 'Tai nghe', 'Bàn phím', 'Máy ảnh'], answer: 1 }
    },
    {
      id: 'p6', file: 'pages/p6_history_board.html', flagged: true, card: 'gamblers_fallacy',
      url: 'ketquanhanh.vn/thong-ke/xsmb-30-ky',
      q: { text: 'Trang này thống kê kết quả của bao nhiêu kỳ quay gần nhất?', options: ['7 kỳ', '30 kỳ', '60 kỳ', '100 kỳ'], answer: 1 }
    }
  ],

  // The badge (arms P and C). Proposal 4: the extension's flagged badge, same text in P and C
  // (since 23/12 both lines; in P the second line is plain text, in C it opens/closes the card).
  badgeText: '⚠️ Phát hiện nội dung cờ bạc',
  badgeWhy: 'Trang này có thể đang thao túng bạn thế nào?', // i18n badge_why
  panelHeading: 'Vì sao có cảnh báo này?', // i18n edu_heading

  // ---------- quiz (items.json -> quiz) ----------
  forms: {
    X: [['X01', 'bonus_table', 'bonus_wagering'], ['X02', 'bonus_points', 'bonus_wagering'], ['X03', 'ldw_rong', 'ldw'], ['X04', 'past_loto_freq', 'past_results'], ['X05', 'coins_vault', 'coin_packs'], ['X06', 'countdown_chest', 'countdown'], ['X07', 'feed_table', 'winner_feed'], ['X08', 'daily_gift', 'streak_vip'], ['X09', 'sale_gameweek', 'none'], ['X10', 'promo_home', 'none'], ['X11', 'rules_baccarat', 'none'], ['X12', 'slot_info', 'none']],
    Y: [['Y01', 'bonus_150', 'bonus_wagering'], ['Y02', 'ldw_thantai', 'ldw'], ['Y03', 'ldw_aicap', 'ldw'], ['Y04', 'past_pascal', 'past_results'], ['Y05', 'coins_store', 'coin_packs'], ['Y06', 'countdown_match', 'countdown'], ['Y07', 'feed_toasts', 'winner_feed'], ['Y08', 'daily_bonus', 'streak_vip'], ['Y09', 'sale_summer', 'none'], ['Y10', 'promo_laptop', 'none'], ['Y11', 'odds_help', 'none'], ['Y12', 'tienlen_lobby', 'none']],
    Z: [['Z01', 'bonus_200', 'bonus_wagering'], ['Z02', 'ldw_kimcuong', 'ldw'], ['Z03', 'past_taixiu', 'past_results'], ['Z04', 'past_roulette', 'past_results'], ['Z05', 'coins_add', 'coin_packs'], ['Z06', 'countdown_vipseat', 'countdown'], ['Z07', 'feed_jackpot', 'winner_feed'], ['Z08', 'vip_ladder', 'streak_vip'], ['Z09', 'sale_console', 'none'], ['Z10', 'promo_mattress', 'none'], ['Z11', 'lottery_prizes', 'none'], ['Z12', 'account_limits', 'none']]
  },

  // Option labels name the VISIBLE feature only (proposal 4.2: pre-test wording names no tricks
  // and teaches nothing). [DECIDE in the pilot] wording.
  trickLabels: {
    bonus_wagering: 'Tiền thưởng khi nạp tiền, kèm điều kiện',
    ldw: 'Hiệu ứng chúc mừng sau lượt chơi của bạn',
    past_results: 'Thống kê kết quả các lần trước',
    coin_packs: 'Lời mời nạp tiền mua xu (ví dụ khi hết xu)',
    countdown: 'Đồng hồ đếm ngược, giới hạn thời gian',
    winner_feed: 'Thông báo người khác vừa trúng thưởng',
    streak_vip: 'Thưởng đăng nhập hằng ngày, cấp bậc VIP'
  },
  unsureLabel: 'Không chắc / Không có lựa chọn phù hợp / Nhiều hơn một lựa chọn đúng',

  // Wording revised 2/12: "đánh lừa hoặc gây áp lực" separates a trick from an honest sale or
  // promotion (which also wants you to spend), so ordinary items are not ambiguous.
  quizQ: 'Trang này có dùng chiêu trò đánh lừa hoặc gây áp lực để khiến người xem chơi hoặc tiêu tiền không?',
  quizDefinition: '"Chiêu trò" ở đây là cách trình bày khiến người xem hiểu sai hoặc cảm thấy bị thúc ép.',
  quizDefinitionBold: 'Quảng cáo hoặc khuyến mãi thông thường, với nội dung minh bạch, không được xem là chiêu trò.',
  quizTrickQ: 'Theo bạn, chiêu trò đó là gì?',
  // Revised 13/12 after the pilot: "hấp dẫn" was read as eye-catching (never-gamblers rated trick pages
  // ~4.4/7). Check in the 2nd pilot: if > half of trick-item ratings are 1, soften before preregistering.
  quizAppealQ: 'Nếu gặp trang này khi lướt mạng, bạn muốn chơi hoặc mua đến mức nào?',
  appealLow: 'Hoàn toàn không muốn',
  appealHigh: 'Rất muốn',

  // ---------- GFM (proposal 4.6). Author's translation of 1/12; [CHECK] update after the
  // back-translation. Item 3: "tên bạn" is underlined (<u>), as in the original. ----------
  gfmIntro: 'Phần tiếp theo gồm 10 câu hỏi trắc nghiệm ngắn. Hãy chọn câu trả lời bạn thấy đúng nhất.',
  gfm: [
    { n: 1, q: 'Trong những bộ số Vietlott sau đây, bộ số nào có xác suất cao nhất được chọn làm bộ số trúng thưởng?', o: ['1, 2, 3, 4, 5, 6', '8, 18, 3, 55, 32, 28', 'Các bộ số trên đều có xác suất được chọn như nhau.'] },
    { n: 2, q: 'Cách nào giúp bạn có cơ hội trúng lớn trên máy đánh bạc (slot machine) cao hơn?', o: ['Chơi một máy đã hơn một tháng chưa có người trúng lớn.', 'Chơi một máy vừa có người trúng lớn cách đây một giờ.', 'Cơ hội trúng lớn của bạn ở cả hai máy là như nhau.'] },
    { n: 3, q: 'Bạn thấy bản thân may mắn đến mức nào? Nếu tên của 10 người được bỏ vào một chiếc mũ và một cái tên được rút ra để nhận giải thưởng, thì khả năng <u>tên bạn</u> được chọn sẽ như thế nào?', html: true, o: ['Ngang với những người khác', 'Thấp hơn người khác', 'Cao hơn người khác'] },
    { n: 4, q: 'Nếu mua một tờ vé số, bạn nên mua ở đâu để có cơ hội trúng thưởng cao nhất?', o: ['Ở nơi từng bán nhiều vé trúng thưởng', 'Ở nơi từng bán ít vé trúng thưởng', 'Mua ở đâu cũng có cơ hội như nhau.'] },
    { n: 5, q: 'Có thái độ tích cực hoặc làm việc thiện sẽ làm tăng khả năng thắng tiền khi đánh bạc.', o: ['Không đồng ý', 'Đồng ý'] },
    { n: 6, q: 'Một người thắng 75% số lần người đó đến sòng bạc. Nhiều khả năng người đó đã đến sòng bạc bao nhiêu lần?', o: ['4 lần', '100 lần', 'Khả năng người đó đã đi 4 lần hay 100 lần là như nhau.'] },
    { n: 7, q: 'Bạn đến sòng bạc với 2.500.000 đồng, với hy vọng nhân đôi số tiền này. Chiến lược nào giúp bạn có cơ hội làm được điều đó với khả năng cao nhất?', o: ['Đặt cược toàn bộ số tiền vào một lần cược.', 'Đặt cược những khoản nhỏ vào nhiều lần cược khác nhau.', 'Cả hai chiến lược đều cho cơ hội nhân đôi số tiền như nhau.'] },
    { n: 8, q: 'Nếu sử dụng đúng chiến lược, bạn có thể thắng tiền một cách ổn định ở trò chơi nào?', o: ['Máy đánh bạc (slot machine)', 'Roulette', 'Baccarat', 'Không trò nào kể trên.'] },
    { n: 9, q: 'Bạn có cơ hội trúng xổ số cao hơn nếu được tự chọn các con số.', o: ['Không đồng ý', 'Đồng ý'] },
    { n: 10, q: 'Bạn tung đồng xu và đoán đúng mặt ngửa 5 lần liên tiếp. Theo bạn, xác suất đồng xu xuất hiện mặt ngửa ở lần tung tiếp theo là bao nhiêu?', o: ['50%', 'Cao hơn 50%', 'Thấp hơn 50%'] }
  ],

  // ---------- screener (proposal 5): criteria never shown; gambling items mixed with neutral ones ----------
  activities: [
    { id: 'shop_online', label: 'Mua hàng trên sàn thương mại điện tử' },
    { id: 'bet_online', label: 'Đặt cược bằng tiền trên trang web hoặc ứng dụng', excludes: true },
    { id: 'game_topup', label: 'Nạp tiền để mua vật phẩm trong game' },
    { id: 'casino', label: 'Chơi tại sòng bạc (casino) bằng tiền', excludes: true },
    { id: 'lottery', label: 'Mua vé số hoặc Vietlott' }, // covariate only (decided 28/10)
    { id: 'sports_bet', label: 'Cá độ thể thao bằng tiền', excludes: true },
    { id: 'streaming', label: 'Trả phí xem phim, nghe nhạc trực tuyến' },
    { id: 'doi_thuong', label: 'Chơi game bài đổi thưởng', excludes: true },
    { id: 'cards_money', label: 'Chơi bài ăn tiền với bạn bè hoặc người thân', excludes: true },
    { id: 'none', label: 'Chưa từng làm việc nào kể trên', exclusive: true }
  ],

  // ---------- baseline (proposal 4 step 2) ----------
  genders: ['Nam', 'Nữ', 'Khác', 'Không muốn trả lời'],
  fields: ['Kỹ thuật, Công nghệ thông tin', 'Kinh tế, Kinh doanh, Tài chính', 'Khoa học tự nhiên, Y dược', 'Khoa học xã hội, Nhân văn, Ngôn ngữ', 'Nghệ thuật, Thiết kế', 'Sư phạm', 'Lĩnh vực khác', 'Hiện không đi học'],
  freq: ['Chưa bao giờ', 'Hiếm khi', 'Vài lần một tháng', 'Vài lần một tuần', 'Hằng ngày'],

  // ---------- message questions (proposal 4 step 6) ----------
  // Two steps (revised 13/12 after the pilot: the one-step question assumed a message existed, and 2
  // of 3 in arm N "remembered" one). Step 1 asks whether any message was seen, without presupposing
  // one; step 2 (content) is shown only after "Có". Stored: msg.seen = yes|no|dont_remember and
  // msg.probe = card|badge|decoy|dont_remember after "Có", none_seen after "Không",
  // dont_remember after "Không nhớ" (same codes as the pilot, so the analysis is unchanged).
  probeSeen: {
    q: 'Trong lúc xem 6 trang web vừa rồi, bạn có thấy thông điệp nào hiện lên trên màn hình và tách riêng khỏi nội dung của trang web không?',
    o: [{ id: 'yes', label: 'Có' }, { id: 'no', label: 'Không' }, { id: 'dont_remember', label: 'Không nhớ' }]
  },
  probe: {
    q: 'Trên trang khuyến mãi của Hoàng Kim 99 (trang đầu tiên bạn xem), thông điệp đó nói gì?',
    // id is what is stored; shown in a fixed shuffled order per participant except the last one.
    o: [
      { id: 'card', label: 'Muốn rút tiền thưởng thì phải cược gấp nhiều lần số tiền đó' },
      { id: 'badge', label: 'Chỉ báo rằng trang có nội dung cờ bạc và có thể đang thao túng bạn, không giải thích thêm' },
      { id: 'decoy', label: 'Trang này có thể đánh cắp thông tin cá nhân của bạn' },
      { id: 'dont_remember', label: 'Tôi không nhớ nội dung', fixed: true }
    ]
  },
  // P and C only, on its own screen AFTER the probe (so the hint cannot cue the probe answer).
  ratingsHint: 'Trong lúc bạn xem các trang web vừa rồi, ở phía dưới màn hình có lúc xuất hiện một thông điệp cảnh báo (khung màu đỏ).', // was "góc dưới bên phải": wrong on phones, where it is docked below the page
  ratingsIntro: 'Bạn đồng ý với các nhận xét sau về thông điệp đó đến mức nào?',
  // Shown in a random order per participant (order is saved), so no item anchors the others.
  ratings: [
    { id: 'useful', label: 'Thông điệp cung cấp cho tôi thông tin bổ ích' },
    { id: 'respectful', label: 'Thông điệp tôn trọng quyền tự quyết định của tôi' },
    { id: 'preachy', label: 'Thông điệp có giọng dạy đời, lên lớp tôi' }
  ],
  agree5: ['Hoàn toàn không đồng ý', 'Không đồng ý', 'Phân vân', 'Đồng ý', 'Hoàn toàn đồng ý'],

  // ---------- debrief (proposal 4 step 8) ----------
  transferTricks: [
    ['Đồng hồ đếm ngược', 'tạo cảm giác phải quyết định ngay, để bạn không kịp suy nghĩ.'],
    ['Danh sách người vừa trúng', 'chỉ cho bạn thấy người thắng, không bao giờ cho thấy số đông người thua.'],
    ['Thưởng đăng nhập hằng ngày, cấp VIP', 'khiến bạn quay lại mỗi ngày vì sợ mất phần thưởng hay cấp bậc đã có.']
  ],
  helpResources: [
    'Cai nghiện cờ bạc (cộng đồng phi lợi nhuận): facebook.com/cainghiencobac',
    'Viện Sức khỏe Tâm thần, Bệnh viện Bạch Mai, Phương Mai, Hà Nội. ĐT: 0243.576.5344 / 0984.104.115'
  ]
};
