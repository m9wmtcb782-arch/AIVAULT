/**
 * 天衡規則化構成要件拆解（人工撰寫之規則，不是法條原文，也不是學說）。
 * 每個要件的 span 必須是官方條文原文的「連續子字串」，測試會逐一驗證，以免模型解釋混入原文。
 * type：subject 主體／object 客體／act 行為／condition 條件／effect 法律效果
 */
export const RULE_SOURCE = '天衡規則化拆解 v1（人工撰寫規則，非法條原文、非學說）';

export const ELEMENT_MAPS = {
  '1': [
    { id: 'a1-obj', type: 'object', label: '審計對象為政府及其所屬機關之財務', span: '政府及其所屬機關財務之審計' },
    { id: 'a1-eff', type: 'effect', label: '依審計法辦理', span: '依本法之規定' }
  ],
  '2': [
    { id: 'a2-1', type: 'act', label: '監督預算之執行', span: '監督預算之執行' },
    { id: 'a2-2', type: 'act', label: '核定收支命令', span: '核定收支命令' },
    { id: 'a2-3', type: 'act', label: '審核財務收支、審定決算', span: '審核財務收支，審定決算' },
    { id: 'a2-4', type: 'act', label: '稽察不法或不忠於職務之行為', span: '稽察財物及財政上之不法或不忠於職務之行為' },
    { id: 'a2-5', type: 'act', label: '考核財務效能', span: '考核財務效能' },
    { id: 'a2-6', type: 'act', label: '核定財務責任', span: '核定財務責任' }
  ],
  '10': [
    { id: 'a10-subj', type: 'subject', label: '行為主體為審計人員', span: '審計人員' },
    { id: 'a10-legal', type: 'condition', label: '依法行使（職權行使須有法律依據）', span: '依法' },
    { id: 'a10-indep', type: 'act', label: '審計職權由審計人員獨立行使（判斷未被他人或工具取代）', span: '獨立行使其審計職權' },
    { id: 'a10-noint', type: 'effect', label: '不受干涉', span: '不受干涉' }
  ],
  '14': [
    { id: 'a14-subj', type: 'subject', label: '審計人員為行使職權', span: '審計人員為行使職權' },
    { id: 'a14-act', type: 'act', label: '查閱簿籍、憑證或其他文件，或檢查現金、財物', span: '向各機關查閱簿籍、憑證或其他文件，或檢查現金、財物' },
    { id: 'a14-duty', type: 'effect', label: '主管人員不得隱匿或拒絕，並應詳實答復或提供', span: '各該主管人員不得隱匿或拒絕' }
  ],
  '15': [
    { id: 'a15-subj', type: 'subject', label: '審計機關派員持審計部稽察證', span: '得派員持審計部稽察證' },
    { id: 'a15-act', type: 'act', label: '向公私團體或個人查詢或調閱文件', span: '向有關之公私團體或個人查詢，或調閱簿籍、憑證或其他文件' },
    { id: 'a15-duty', type: 'effect', label: '負責人不得隱匿或拒絕', span: '各該負責人不得隱匿或拒絕' }
  ],
  '16': [
    { id: 'a16-pre', type: 'condition', label: '行使前二條（第14、15條）之職權', span: '行使前二條之職權' },
    { id: 'a16-rec', type: 'act', label: '詢問事項得作成筆錄並由受詢人簽名或蓋章', span: '得作成筆錄，由受詢人簽名或蓋章' },
    { id: 'a16-need', type: 'condition', label: '必要時', span: '必要時' },
    { id: 'a16-seal', type: 'effect', label: '得臨時封鎖並提取簿籍、憑證或文件', span: '得臨時封鎖各項有關簿籍、憑證或其他文件，並得提取全部或一部' }
  ],
  '40': [
    { id: 'a40-subj', type: 'subject', label: '審計機關派員赴徵收機關辦理賦稅捐費審計', span: '審計機關派員赴徵收機關辦理賦稅捐費審計事務' },
    { id: 'a40-cond', type: 'condition', label: '發現計算錯誤或違法情事', span: '如發現有計算錯誤或違法情事' },
    { id: 'a40-eff', type: 'effect', label: '得通知該管機關查明，依法處理', span: '得通知該管機關查明，依法處理' }
  ],
  '41': [
    { id: 'a41-subj', type: 'subject', label: '審計機關派員就地辦理審計事務', span: '審計機關派員赴各機關就地辦理審計事務' },
    { id: 'a41-duty', type: 'act', label: '應評核內部控制建立及執行之有效程度', span: '應評核其相關內部控制建立及執行之有效程度' },
    { id: 'a41-eff', type: 'effect', label: '據以決定審核之詳簡範圍', span: '決定其審核之詳簡範圍' }
  ],
  '42': [
    { id: 'a42-subj', type: 'subject', label: '審計人員就地辦理審計事務', span: '審計人員就地辦理各機關審計事務時' },
    { id: 'a42-notice', type: 'act', label: '得通知機關將報表送查核', span: '得通知該機關，將各項報表送審計人員查核' },
    { id: 'a42-check', type: 'effect', label: '得隨時檢查簿籍並與憑證、現金、財物核對', span: '該審計人員對其簿籍得隨時檢查，並與有關憑證及現金、財物等核對' }
  ],
  '43': [
    { id: 'a43-subj', type: 'subject', label: '審計人員就地辦理審計事務', span: '審計人員就地辦理各機關審計事務' },
    { id: 'a43-eff', type: 'effect', label: '審核結果應報由該管審計機關核定', span: '應將審核結果，報由該管審計機關核定之' }
  ],
  '65': [
    { id: 'a65-subj', type: 'subject', label: '審計機關辦理公務機關審計事務', span: '審計機關辦理公務機關審計事務' },
    { id: 'a65-1', type: 'act', label: '注意處理程序及有關法令', span: '業務、財務、會計、事務之處理程序及其有關法令' },
    { id: 'a65-2', type: 'act', label: '注意計畫進度、預算執行及績效', span: '各項計畫實施進度、收支預算執行經過及其績效' },
    { id: 'a65-3', type: 'act', label: '注意財產運用及盤查', span: '財產運用有效程度及現金、財物之盤查' },
    { id: 'a65-4', type: 'act', label: '注意應收應付及資產負債之查證', span: '應收、應付帳款及其他資產、負債之查證核對' }
  ],
  '67': [
    { id: 'a67-subj', type: 'subject', label: '審計機關審核各機關或各基金決算', span: '審計機關審核各機關或各基金決算' },
    { id: 'a67-1', type: 'act', label: '注意違法失職或不當情事之有無', span: '違法失職或不當情事之有無' },
    { id: 'a67-2', type: 'act', label: '注意預算數之超過或賸餘', span: '預算數之超過或賸餘' }
  ],
  '69': [
    { id: 'a69-subj', type: 'subject', label: '審計機關考核各機關之績效', span: '審計機關考核各機關之績效' },
    { id: 'a69-cond', type: 'condition', label: '認為有未盡職責或效能過低', span: '如認為有未盡職責或效能過低者' },
    { id: 'a69-eff', type: 'effect', label: '通知上級機關長官並報告監察院', span: '除通知其上級機關長官外，並應報告監察院' }
  ],
  '71': [
    { id: 'a71-subj', type: 'subject', label: '各機關人員對財務上行為應負之責任', span: '各機關人員對於財務上行為應負之責任' },
    { id: 'a71-eff', type: 'effect', label: '非經審計機關審查決定不得解除', span: '非經審計機關審查決定，不得解除' }
  ],
  '72': [
    { id: 'a72-ref', type: 'condition', label: '有第五十八條所列情事', span: '第五十八條所列情事' },
    { id: 'a72-find', type: 'condition', label: '經審計機關查明未盡善良管理人應有之注意', span: '經審計機關查明未盡善良管理人應有之注意時' },
    { id: 'a72-eff', type: 'effect', label: '機關長官及主管人員負損害賠償之責', span: '該機關長官及主管人員應負損害賠償之責' }
  ]
};
export const TEST_ARTICLES = Object.keys(ELEMENT_MAPS);
