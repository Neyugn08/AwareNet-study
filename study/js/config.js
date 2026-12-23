// Study settings. Fill the [FILL] values before the pilot; everything else follows
// research_proposal.txt (AwareNet docs/research, private). URL flags for testing:
//   ?pilot=1   pilot mode: data marked pilot, own allocation counter, pilot also takes form Z
//   ?dev=1     developer mode: short timers, nothing is sent, JSON shown at the end
//   ?dev=1&arm=C&order=XY   force an arm (N/P/C) and form order (XY/YX) in dev mode
window.STUDY_CONFIG = {
  version: 1,

  // Google Apps Script web app URL (apps-script/Code.gs, "Deploy > Web app"). [FILL]
  endpoint: 'https://script.google.com/macros/s/AKfycbxDaxDj8w2lw5X1QmRqBFcoK2QblbIMDMByJfETTmrsSmK0uQ65u0VZHoiuIlOvfLpyBg/exec',

  // Payment: a separate Google Form (completion code + phone/MoMo + session date + retest opt-in).
  // Use the form's "Get pre-filled link" and put {code} where the completion code goes. [FILL]
  paymentFormUrl: 'https://docs.google.com/forms/d/e/1FAIpQLSeT6PlYI5d_De_l-x2qheNb694HQYMHnjO6IMUE7b4sNsVe1A/viewform?usp=pp_url&entry.561269477={code}',
  paymentText: '10.000đ', // main study, decided 13/12 after the pilot (pilot paid 15.000đ)

  // Optional delayed retest (proposal 4.5). false = drop it (no opt-in question, no retest code).
  retestEnabled: true, // retest GO (13/12); off during the second pilot, turn on (true) for the main study
  retestPaymentText: '5.000đ', // decided 23/12 (was 8.000đ); same as PAY in apps-script/invites.gs
  retestPaymentFormUrl: 'https://docs.google.com/forms/d/e/1FAIpQLSeIeT6rPum7ZhlnKvVKBPOkJ_cFI95wjJzswJIV923cPXPwJA/viewform?usp=pp_url&entry.1801482748={code}', // [FILL] separate form: retest completion code + phone/MoMo

  // Author contact shown on the information sheet and the debrief. [FILL]
  contact: 'vukhangnguyen08@gmail.com',

  // Last day a participant can ask for their answers to be deleted (by sending the completion
  // code). The codes are deleted after this date (proposal section 6). [DECIDE] if the stop date moves.
  withdrawBy: '20/01/2027',  // moved 22/12: after the retest close (7/1) and its payments

  // Minimum viewing time per browsing page before "Tiếp tục" unlocks (proposal 4: 25 s, DECIDE
  // after the pilot). Same in every arm.
  minPageSeconds: 25,
  devPageSeconds: 3,

  // Eligibility (proposal 5).
  minAge: 18,
  maxAge: 24,

  // Ask "which trick?" in the pre-test too (proposal 4.2: same format in both tests). The options
  // name visible features only, never explain them.
  trickQuestionInPretest: true,

  // Appeal rating (1-7) on the delayed retest form Z (the post-test always has it).
  appealInRetest: false
};
