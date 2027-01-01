import Foundation

struct Form: Identifiable, Hashable, Codable {
    let id: String, name: String, about: String, group: String, what: String, how: String, heads: [String]
}

/// AI 에게 보내는 부탁 글과 그 답을 읽는 법. 뜻은 pkg/Sorigul/app/sorigul.py 의 prompt_* 와 같다.
enum Prompts {
    static let groups = ["일반", "회의", "학습", "인터뷰", "상담", "재무", "콘텐츠", "세일즈"]
    static let forms: [Form] = [
        .init(id: "simple", name: "짧은 요약", about: "꼭 알아야 할 것만 짧게 추려요", group: "일반", what: "녹음", how: "한 화면 안에 들어오게 아주 짧게", heads: ["한눈에 보기", "꼭 기억할 것"]),
        .init(id: "phone", name: "전화 통화", about: "듣지 않은 사람에게 그대로 전할 수 있게 정리해요", group: "일반", what: "전화 통화", how: "듣지 않은 사람에게 그대로 전할 수 있게", heads: ["무슨 전화인가", "들은 내용", "전한 내용", "약속한 것", "다시 연락할 일"]),
        .init(id: "minutes", name: "회의록", about: "안건, 논의, 결정, 할 일로 나눠 적어요", group: "회의", what: "회의", how: "회의에 없던 사람도 알 수 있게", heads: ["안건", "논의 내용", "결정 사항", "할 일", "다음 일정"]),
        .init(id: "weekly", name: "주간 회의", about: "지난주와 이번 주에 하는 일을 정리해요", group: "회의", what: "주간 회의", how: "지난주와 이번 주에 무엇을 하는지 드러나게", heads: ["한눈에 보기", "지난주에 한 일", "이번 주에 할 일", "막힌 점과 도움이 필요한 것", "정한 것"]),
        .init(id: "one_on_one", name: "1:1 면담", about: "서로 이야기하고 약속한 것을 모아요", group: "회의", what: "둘이 나눈 1:1 면담", how: "서로 무엇을 이야기하고 약속했는지 드러나게", heads: ["한눈에 보기", "나눈 이야기", "잘된 점과 어려운 점", "바라는 것", "서로 하기로 한 것"]),
        .init(id: "brainstorm", name: "아이디어 모으기", about: "나온 생각을 빠짐없이 늘어놓아요", group: "회의", what: "생각을 모으는 자리", how: "나온 생각이 빠짐없이 드러나게", heads: ["한눈에 보기", "나온 생각", "반응이 좋았던 것", "걸리는 점", "더 알아볼 것"]),
        .init(id: "board", name: "이사회·공공 회의", about: "누가 무엇을 왜 정했는지 공식 기록으로 남겨요", group: "회의", what: "이사회나 공공 기관의 공식 회의", how: "의견과 결정의 까닭이 분명히 드러나게, 공식 회의록의 말투로", heads: ["회의 개요", "안건별 논의", "결정 사항과 까닭", "반대나 보류 의견", "뒤이어 할 일"]),
        .init(id: "townhall", name: "전체 공유 회의", about: "참석하지 못한 사람도 새 소식을 알 수 있어요", group: "회의", what: "모든 구성원에게 알리는 회의", how: "새로 알린 것과 묻고 답한 것이 드러나게", heads: ["한눈에 보기", "새 소식", "바뀌는 것", "묻고 답한 것", "각자 할 일"]),
        .init(id: "kickoff", name: "프로젝트 첫 회의", about: "목표와 맡은 일, 일정을 처음부터 맞춰 둬요", group: "회의", what: "프로젝트를 시작하는 회의", how: "함께할 사람들이 같은 그림을 갖게", heads: ["목표", "범위와 하지 않을 것", "맡은 사람과 역할", "일정", "걱정되는 점", "다음 할 일"]),
        .init(id: "standup", name: "짧은 점검 회의", about: "한 사람씩 하는 일과 막힌 점을 모아요", group: "회의", what: "날마다 하는 짧은 점검 회의", how: "사람마다 한 일, 할 일, 막힌 점이 드러나게", heads: ["사람별 진행 상황", "막힌 문제", "정한 것", "할 일"]),
        .init(id: "retro", name: "돌아보기", about: "잘된 점과 고칠 점을 나눠 적어요", group: "회의", what: "지난 일을 돌아보는 회의", how: "잘된 점과 고칠 점이 나란히 드러나게", heads: ["한눈에 보기", "잘된 점", "아쉬운 점", "다음에 해 볼 것", "맡은 사람"]),
        .init(id: "project", name: "프로젝트 점검", about: "어디까지 왔고 무엇이 걸리는지 보여요", group: "회의", what: "프로젝트를 점검하는 회의", how: "어디까지 왔고 무엇이 걸리는지 드러나게", heads: ["한눈에 보기", "지금까지 된 것", "늦어지거나 걸리는 것", "일정과 바뀐 것", "정한 것", "다음에 할 일"]),
        .init(id: "class", name: "강의·수업", about: "시험 전에 다시 보기 좋게 정리해요", group: "학습", what: "강의나 수업", how: "시험 전에 다시 보며 공부할 수 있게", heads: ["한눈에 보기", "배운 내용", "보기와 문제 풀이", "중요하다고 한 것", "과제와 다음 수업"]),
        .init(id: "cornell", name: "코넬 노트", about: "질문, 필기, 요약으로 나눠 복습하기 좋아요", group: "학습", what: "강의나 수업", how: "코넬 노트처럼 질문을 먼저 적고 그 답을 짝지어", heads: ["핵심 질문", "필기", "세 줄 요약"]),
        .init(id: "exam", name: "시험 대비 문제", about: "배운 내용으로 풀어 볼 문제를 만들어요", group: "학습", what: "강의나 수업", how: "시험에 나올 만한 문제와 답, 까닭을 짝지어", heads: ["꼭 외울 것", "예상 문제", "답과 까닭"]),
        .init(id: "seminar", name: "세미나·발표", about: "발표를 못 들은 사람도 줄거리를 알 수 있어요", group: "학습", what: "세미나나 발표", how: "발표를 듣지 못한 사람도 줄거리를 알 수 있게", heads: ["한눈에 보기", "발표한 내용", "근거와 숫자", "오간 질문", "더 찾아볼 것"]),
        .init(id: "training", name: "교육·온보딩", about: "나중에 혼자 따라 할 수 있게 적어요", group: "학습", what: "새로 온 사람을 위한 교육이나 안내", how: "나중에 혼자 따라 할 수 있게", heads: ["한눈에 보기", "배운 내용", "하는 방법과 순서", "조심할 점", "물어볼 곳과 참고할 것"]),
        .init(id: "sermon", name: "설교·강론", about: "본문 말씀과 전하려는 뜻을 나눠 적어요", group: "학습", what: "설교나 강론", how: "본문과 전하려는 뜻, 삶에서 해 볼 것이 드러나게", heads: ["주제", "본문 말씀", "전하려는 뜻", "기억할 말", "해 볼 것"]),
        .init(id: "talk", name: "인터뷰", about: "말한 사람의 생각과 경험을 살려요", group: "인터뷰", what: "인터뷰", how: "말한 사람의 생각과 경험이 드러나게", heads: ["한눈에 보기", "어떤 사람인가", "묻고 답한 것", "인상 깊은 말", "새로 알게 된 것"]),
        .init(id: "interview", name: "면접", about: "묻고 답한 것과 눈여겨볼 말을 모아요", group: "인터뷰", what: "면담이나 인터뷰", how: "무엇을 묻고 어떻게 답했는지 드러나게", heads: ["한눈에 보기", "질문과 답", "눈여겨볼 말", "더 알아볼 것"]),
        .init(id: "user", name: "사용자 인터뷰", about: "여러 사람의 이야기를 같은 틀로 견줄 수 있어요", group: "인터뷰", what: "제품을 쓰는 사람과 나눈 인터뷰", how: "겪은 일과 바라는 것이 그 사람의 말로 드러나게", heads: ["어떤 사람인가", "지금 쓰는 방법", "불편한 점", "바라는 것", "기억에 남는 말"]),
        .init(id: "call", name: "상담", about: "왜 연락했고 무엇을 정했는지 보여요", group: "상담", what: "통화나 상담", how: "왜 연락했고 무엇을 정했는지 드러나게", heads: ["연락한 까닭", "서로 바란 것", "정한 것", "다음에 할 일"]),
        .init(id: "advice", name: "전문가 상담", about: "법률, 세무, 노무 상담에서 들은 조언을 모아요", group: "상담", what: "법률이나 세무, 노무 전문가와의 상담", how: "들은 조언과 내가 할 일이 헷갈리지 않게. 녹음에 없는 판단은 덧붙이지 말고", heads: ["물어본 것", "들은 조언", "준비할 서류", "기한", "할 일"]),
        .init(id: "mind", name: "마음 상담", about: "나눈 이야기와 다음에 이어 갈 것을 적어요", group: "상담", what: "마음을 돌보는 상담", how: "말한 사람의 느낌과 상담자가 본 것이 나뉘게. 녹음에 없는 진단은 하지 말고", heads: ["나눈 이야기", "말한 느낌", "상담자가 본 것", "다음까지 해 볼 것"]),
        .init(id: "student", name: "학생 상담", about: "학생의 생각과 앞으로 도울 일을 정리해요", group: "상담", what: "학생과의 상담", how: "학생의 말과 도울 일이 드러나게", heads: ["학생의 이야기", "잘하고 있는 것", "어려워하는 것", "도울 일", "다음 상담에서 볼 것"]),
        .init(id: "clinic", name: "진료 상담", about: "증상과 들은 설명, 지킬 것을 나눠 적어요", group: "상담", what: "병원 진료", how: "말한 증상과 의료진의 설명이 나뉘게. 녹음에 없는 진단이나 약은 적지 말고", heads: ["말한 증상", "들은 설명", "약과 치료", "지킬 것", "다음 진료"]),
        .init(id: "invest", name: "투자 미팅", about: "사업 내용과 오간 질문, 조건을 모아요", group: "재무", what: "투자를 두고 만난 자리", how: "사업의 내용과 오간 숫자, 조건이 드러나게. 투자 판단은 하지 말고", heads: ["사업 내용", "숫자로 말한 것", "오간 질문과 답", "조건", "다음 일정"]),
        .init(id: "earnings", name: "실적 발표", about: "실적과 앞으로의 계획을 숫자와 함께 적어요", group: "재무", what: "기업의 실적 발표", how: "말한 숫자를 그대로 옮겨. 투자 판단은 하지 말고", heads: ["한눈에 보기", "실적", "앞으로의 계획", "묻고 답한 것", "눈여겨볼 숫자"]),
        .init(id: "video", name: "영상", about: "끝까지 보지 않아도 요점을 알 수 있어요", group: "콘텐츠", what: "영상", how: "영상을 보지 않아도 요점을 알 수 있게", heads: ["한눈에 보기", "나온 차례대로", "근거와 숫자", "기억할 말"]),
        .init(id: "client", name: "고객 미팅", about: "고객이 바라는 것과 우리가 약속한 것을 나눠요", group: "세일즈", what: "고객과 만난 회의", how: "고객이 무엇을 바라고 우리가 무엇을 약속했는지 드러나게", heads: ["한눈에 보기", "고객이 바라는 것", "우리가 설명한 것", "걱정하거나 망설인 점", "정한 것", "다음에 할 일"]),
        .init(id: "discover", name: "기회 찾기", about: "상대가 겪는 문제와 도울 수 있는 일을 적어요", group: "세일즈", what: "새 고객을 처음 알아 가는 회의", how: "상대의 문제와 결정하는 방식이 드러나게", heads: ["상대가 하는 일", "겪는 문제", "바라는 결과", "결정하는 사람과 때", "다음 할 일"]),
        .init(id: "deal", name: "계약 이야기", about: "정한 조건과 남은 일을 분명히 해요", group: "세일즈", what: "계약 조건을 이야기한 회의", how: "정한 것과 아직 정하지 않은 것이 나뉘게", heads: ["정한 조건", "아직 정하지 않은 것", "서로 약속한 것", "기한", "할 일"]),
    ]

    static let stamps = "받아쓴 글의 문단 앞에는 [12:40] 이나 [1:02:03] 같은 시각 표시가 있습니다. 항목마다 줄 끝에 그 내용이 나온 부분의 시각 표시를 대괄호째 붙이세요. 예: - 출시 일정을 3분기로 미룸 [12:40]\n시각 표시는 글에 실제로 있는 것만 글에 적힌 모양 그대로 쓰고, 새로 만들거나 바꾸지 마세요. 어느 부분인지 알 수 없으면 시각 표시 없이 쓰세요.\n"

    /// 할 일 끝에 맡은 쪽과 기한을 적는 법 (기기 안 요약의 Digest.tail 과 같은 모양)
    static let owed = "줄 끝 괄호 안에 그 일을 맡은 사람이나 부서와 말한 기한을 '(디자인팀, 기한: 다음 주)'처럼 붙이세요. 하나만 알 수 있으면 '(디자인팀)'이나 '(기한: 다음 주)'처럼 그것만, 둘 다 알 수 없으면 '(미정)'이라고 씁니다. 하겠다고 한 사람의 이름은 모르지만 하는 일(기획, 개발 등)이 글에서 분명하면 그것으로 적으세요. 글에서 드러나지 않는 것은 지어내지 말고, '참석자 2' 같은 말은 쓰지 마세요."

    static func summary(_ r: RecordText, source: String, form: Form?, refs: String, out: String) -> String {
        let doc = r.doc
        var p = "아래는 \(doc ? "문서의 본문" : "녹음을 받아쓴 글")입니다.\n제목: \(r.title)\n날짜: \(r.date)\(r.people.isEmpty ? "" : "\n참석자: " + r.people)\n\n[글]\n\(source)\n[글 끝]\n\n"
        if !r.memo.isEmpty { p += "[사용자의 메모]\n\(r.memo)\n[메모 끝]\n메모는 사용자가 직접 적은 것이니 중요하게 다루세요.\n\n" }
        if !refs.isEmpty { p += "[참고 자료]\n\(refs)\n[참고 자료 끝]\n참고 자료는 말의 뜻을 바로 이해하는 데에만 쓰고, 글에 없는 내용을 옮겨 적지 마세요.\n\n" }
        let mark = doc ? "문단 앞의 [p.3] 은 쪽 번호입니다. 항목마다 줄 끝에 그 내용이 나온 쪽을 대괄호째 붙이세요.\n" : stamps
        p += "첫 줄은 '# '로 시작하는 제목(30자 안쪽)으로 쓰세요. 소제목은 '## '로, 그 아래의 작은 제목은 '### '로, 내용은 '- '로 시작하는 짧은 항목으로 씁니다.\n" + mark
        if let form {
            p += "이 글은 \(form.what)입니다. \(form.how) 정리하세요. 소제목은 아래 것만 이 차례로 쓰고, 내용이 없는 소제목에는 '- 없음'이라고 쓰세요.\n" + form.heads.map { "## " + $0 }.joined(separator: "\n") + form.heads.filter(Digest.isJob).map { "\n‘\($0)’은 한 줄에 하나씩 쓰고, \(owed)" }.joined()
        } else {
            p += "이 내용을 읽지 않은 사람이 바로 이해하도록 요약하세요. 항목은 '~함', '~임'처럼 짧게 끝맺고, 소제목은 이 차례로 쓰세요.\n1) 맨 처음 소제목은 '## 핵심 요약'. 무엇을 다뤘고 무엇이 남았고 언제까지인지 세 줄쯤.\n2) 그다음은 이야기한 주제마다 '## ' 뒤에 그 주제의 이름을 붙인 소제목을 하나씩, 이야기한 차례대로. 번호는 붙이지 않습니다. 짧은 글은 2~4개, 긴 글은 10개까지. 그 아래에 정한 것과 중요한 내용을 숫자와 조건을 살려 적고, 아직 정하지 못한 것은 그렇다고 적습니다.\n3) 맨 끝 소제목은 '## 할 일'. 앞으로 해야 할 일만 '1. '처럼 번호를 붙여 한 줄에 하나씩 쓰고, \(owed) 할 일이 없으면 이 소제목은 뺍니다."
        }
        return p + (out == "ko" ? "" : "\n\n답은 모두 \(Lang.name(out))로 쓰세요.")
    }

    /// 이야기한 차례 그대로 적는 시간순 요약 (모양은 Flow)
    static func flow(_ r: RecordText, source: String, out: String) -> String {
        let doc = r.doc, mark = doc ? "[p.3]" : "[12:40]"
        return "아래는 \(doc ? "문서의 본문" : "녹음을 받아쓴 글")입니다.\n제목: \(r.title)\n\n[글]\n\(source)\n[글 끝]\n\n처음부터 끝까지 \(doc ? "적힌" : "이야기한") 차례 그대로 나눠 적으세요. 뒤에 나온 이야기를 앞으로 옮기거나 한데 모으지 마세요.\n1) 큰 대목은 '## 1. 이름'. \(doc ? "본문의 큰 갈래마다" : "십 분쯤에") 하나꼴로, 짧은 글은 한두 개만.\n2) 큰 대목마다 작은 대목을 '### 1-1. 이름 \(mark)'으로 두세 개. 끝의 표시는 그 이야기가 시작된 문단 앞에 있는 \(doc ? "쪽 번호를" : "시각을") 그대로 옮기고, 새로 만들지 마세요.\n3) 작은 대목마다 '- '로 시작하는 요점을 두 개에서 다섯 개. '~함', '~임'처럼 짧게 끝맺고, 숫자와 조건을 살립니다. 요점에는 표시를 붙이지 않습니다.\n4) 큰 대목마다 가장 중요한 요점 하나는 '- ★ '로 시작하세요.\n제목이나 머리말, 다른 소제목은 쓰지 마세요." + (out == "ko" ? "" : "\n\n답은 모두 \(Lang.name(out))로 쓰세요.")
    }

    static func notes(_ part: String) -> String {
        "아래는 긴 글의 한 부분입니다. 여기서 이야기한 내용을 '- '로 시작하는 문장 3~8개로 적으세요. 무엇을 정했고 왜 그런지, 아직 무엇을 못 정했는지, 누가 무엇을 언제까지 하는지가 드러나게 쓰고, 말한 사람 이름과 숫자는 그 문장 안에 넣으세요. 이름이나 숫자만 늘어놓지 마세요. 인사와 잡담은 빼고, 문장 끝에 그 내용이 나온 문단의 [12:40] 같은 표시를 그대로 붙이세요. 다른 말은 쓰지 마세요.\n\n[글]\n\(part)\n[글 끝]"
    }

    static func title(_ r: RecordText, _ source: String) -> String {
        "아래 글에 어울리는 제목을 하나 지으세요. 25자 안쪽의 한국어로, 무엇에 대한 이야기인지 바로 알 수 있게 쓰세요. 제목만 쓰고 따옴표나 다른 말은 쓰지 마세요.\n\n[글]\n\(source.prefix(6000))\n[글 끝]"
    }

    static let notFound = "녹음에서 이 내용은 찾지 못했어요."

    static func ask(_ question: String, _ parts: [(RecordText, String)]) -> String {
        let many = parts.count > 1
        var p = ""
        for (i, (r, text)) in parts.enumerated() { p += "[기록 \(i + 1)] 제목: \(r.title) / 날짜: \(r.date)\n\(text)\n[기록 \(i + 1) 끝]\n\n" }
        return p + "[질문]\n\(question)\n\n위 기록에 있는 내용만으로 [질문]에 답하세요.\n- 한국어로 짧게, 세 문장 또는 다섯 줄 안쪽으로 답하세요. 인사말이나 머리말은 쓰지 마세요.\n- 근거가 된 부분의 표시를 \(many ? "[기록 1 12:40]" : "[12:40]")처럼 대괄호째 문장 끝에 붙이세요. 실제로 있는 표시만 쓰세요.\n- 답이 들어 있지 않으면 지어내지 말고 '\(notFound)'라고만 쓰세요.\n\n" + nextRule
    }
    static let nextRule = "답을 다 쓴 뒤 빈 줄을 두고 마지막에 '[이어서]' 라고 쓰고, 이어서 물어볼 만한 짧은 질문(30자 안쪽) 세 개를 한 줄에 하나씩 쓰세요."

    /// 답과 이어서 물어볼 질문을 나눈다.
    static func answer(_ text: String) -> (String, [String]) {
        guard let cut = text.range(of: "[이어서]") else { return (text.trimmingCharacters(in: .whitespacesAndNewlines), []) }
        let next = text[cut.upperBound...].split(separator: "\n").map { $0.trimmingCharacters(in: CharacterSet(charactersIn: " -*•0123456789.)\"'")) }.filter { !$0.isEmpty }
        return (text[..<cut.lowerBound].trimmingCharacters(in: .whitespacesAndNewlines), Array(next.prefix(3)))
    }

    static func trans(_ rows: [String], from: String, to: String) -> String {
        let l = Lang.name(to)
        return "아래 [옮길 줄]은 \(Lang.name(from))로 적혀 있습니다. 줄마다 \(l)로 옮기세요.\n- 줄마다 앞의 번호를 그대로 붙여 \"번호) 옮긴 글\" 모양으로 한 줄씩 답하세요. 줄을 합치거나 나누거나 빼지 마세요.\n- 옮긴 줄만 쓰세요. 설명, 인사말, 원문은 쓰지 마세요.\n- 사람 이름, 회사 이름, 숫자, 날짜는 그대로 두세요.\n- 뜻을 더하거나 빼지 말고 자연스럽게 옮기세요.\n\n[옮길 줄]\n" + rows.enumerated().map { "\($0.offset + 1)) \($0.element)" }.joined(separator: "\n") + "\n[옮길 줄 끝]"
    }
    static func readRows(_ text: String, _ count: Int) -> [Int: String] {
        var out: [Int: String] = [:]
        for line in text.split(separator: "\n") {
            guard let m = line.firstMatch(of: /^\s*(\d+)\s*[).]\s*(.+)$/), let n = Int(m.1), n > 0, n <= count, out[n - 1] == nil else { continue }
            out[n - 1] = String(m.2)
        }
        return out
    }

    static func quiz(_ part: String, count: Int, short: Bool, level: String, lang: String) -> String {
        let hard = ["easy": "- 이 글에 그대로 적힌 이름, 날짜, 수처럼 한 번 들으면 떠올릴 수 있는 쉬운 것을 물으세요.\n", "hard": "- 까닭과 결과, 둘의 차이, 조건처럼 내용을 둘 이상 이어서 생각해야 답할 수 있는 어려운 것을 물으세요.\n"][level] ?? ""
        let shape = short ? "문제: (질문)\n정답: (글에 적힌 낱말이나 짧은 말)\n다른 표현: (쉼표로 나눠 쓰거나 없음)\n해설: (한 문장)" : "문제: (질문)\n1) (보기)\n2) (보기)\n3) (보기)\n4) (보기)\n정답: (맞는 보기의 번호 하나)\n해설: (한 문장)"
        return "아래 글만 읽고 답할 수 있는 \(short ? "단답형" : "객관식") 문제를 \(count)개 만드세요.\n규칙:\n\(lang == "ko" ? "" : "- 질문, 보기, 정답, 해설은 \(Lang.name(lang))로 쓰세요. 줄 앞의 '문제:', '정답:', '해설:' 같은 말은 한국어 그대로 두세요.\n")- 글에 실제로 나온 내용만 묻고, 정답은 글에서 분명히 확인할 수 있어야 합니다. 서로 다른 내용을 물으세요.\n\(short ? "- 문제 안에 정답을 적지 마세요.\n" : "- 보기는 4개이고 서로 달라야 하며, 맞는 보기는 하나뿐이어야 합니다. 맞는 보기의 자리는 고루 섞으세요.\n")\(hard)- 한국어로, 문제마다 아래 모양 그대로 쓰고 문제 사이는 빈 줄로 나누세요. 다른 말은 쓰지 마세요.\n\(shape)\n\n[글]\n\(part)\n[글 끝]"
    }

    /// AI 가 꾸미려고 넣은 표시(굵게, 제목)를 뗀 한 줄
    private static func plain(_ raw: Substring) -> String { raw.replacingOccurrences(of: "**", with: "").trimmingCharacters(in: CharacterSet(charactersIn: "# \t")) }
    static func readQuiz(_ text: String) -> [QuizItem] {
        var out: [QuizItem] = [], q = "", choices: [String] = [], ans = "", accept = "", why = ""
        func flush() {
            defer { q = ""; choices = []; ans = ""; accept = ""; why = "" }
            guard !q.isEmpty, !ans.isEmpty else { return }
            if choices.count == 4, Set(choices).count == 4, let n = Int(ans.filter(\.isNumber).prefix(1)), (1...4).contains(n) { out.append(.init(q: q, choices: choices, answer: n - 1, why: why)) }
            else if choices.isEmpty, ans.count <= 40 { out.append(.init(q: q, word: ans, accept: accept.hasPrefix("없음") ? [] : accept.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }, why: why)) }
        }
        for raw in text.split(separator: "\n") {
            let line = plain(raw)
            let cut = { (h: String) in line.dropFirst(h.count).trimmingCharacters(in: .whitespaces) }
            if let m = line.firstMatch(of: /^문제\s*\d*\s*[:.]\s*(.+)$/) { flush(); q = String(m.1) }
            else if let m = line.firstMatch(of: /^(?:[1-4]\s*[).]|[①②③④])\s*(.+)$/), ans.isEmpty { choices.append(String(m.1)) }
            else if line.hasPrefix("정답:") { ans = cut("정답:"); if let c = ans.first, let n = "①②③④".firstIndex(of: c) { ans = String("①②③④".distance(from: "①②③④".startIndex, to: n) + 1) } }
            else if line.hasPrefix("다른 표현:") { accept = cut("다른 표현:") }
            else if line.hasPrefix("해설:") { why = cut("해설:") }
        }
        flush()
        return out
    }

    static func slides(_ topic: String, _ source: String, count: Int, lang: String) -> String {
        var p = source.isEmpty ? "" : "[자료]\n\(source)\n[자료 끝]\n\n"
        p += topic.isEmpty ? "" : "[발표 주제와 요구 사항]\n\(topic)\n\n"
        return p + """
        \(source.isEmpty ? "주제로" : "자료에 있는 내용만으로") 발표 슬라이드를 \(count)장 안팎으로 만드세요.
        - 첫 장의 모양은 '표지', 둘째 장은 '목차', 마지막 장은 '정리'로 하세요. 나머지 장은 내용에 맞는 모양을 고르고, 같은 모양을 세 장 넘게 잇지 마세요.
        - 모양과 줄 쓰는 법:
          표지 = 제목은 전체 제목. 첫 줄은 부제목, 둘째 줄은 누구를 위한 발표인지 짧은 꼬리표
          목차 = 줄마다 다룰 내용 하나
          요점 = 2~4줄, 줄마다 "머리말: 설명"
          비교 = 둘이나 셋을 견줄 때. 줄마다 "이름: 특징 / 특징 / 특징"
          순서 = 차례나 단계가 있을 때. 3~5줄, 줄마다 "단계 이름: 설명"
          숫자 = \(source.isEmpty ? "널리 알려진 확실한 숫자가 있을 때만" : "자료에 숫자가 있을 때만"). 2~4줄, 줄마다 "숫자와 단위: 그 숫자의 뜻"
          한마디 = 꼭 기억할 문장 하나만 한 줄
          정리 = 3~5줄, 줄마다 기억할 것 하나
        - 제목은 30자, 머리말은 12자, 설명은 60자 안쪽으로 쓰세요. 지어낸 숫자나 이름을 쓰지 마세요.
        - \(Lang.name(lang))로 쓰되 '모양:', '제목:', '말할 내용:'과 모양 이름은 한국어 그대로 두세요. 장마다 아래 모양 그대로 쓰고 장 사이는 빈 줄로 나누세요. 다른 말은 쓰지 마세요.
        모양: (모양 이름)
        제목: (슬라이드 제목)
        - (줄)
        - (줄)
        말할 내용: (한두 문장)
        """
    }
    static func readSlides(_ text: String) -> [Slide] {
        let looks = ["표지", "목차", "요점", "비교", "순서", "숫자", "한마디", "정리"]
        var out: [Slide] = [], look = ""
        for raw in text.split(separator: "\n") {
            let line = plain(raw)
            if let m = line.firstMatch(of: /^모양\s*[:：]\s*(.+)$/) { look = looks.first { m.1.contains($0) } ?? ""; continue }
            if let m = line.firstMatch(of: /^(?:제목|Title|タイトル|标题)\s*\d*\s*[:：]\s*(.+)$/) { out.append(Slide(title: String(m.1.prefix(120)), bullets: [], look: look)); look = "" }
            else if let m = line.firstMatch(of: /^(?:말할 내용|Notes?|話す内容|讲稿)\s*[:：]\s*(.+)$/), !out.isEmpty { out[out.count - 1].notes = String(m.1) }
            else if line.hasPrefix("-") || line.hasPrefix("•") || line.hasPrefix("* "), !out.isEmpty { out[out.count - 1].bullets.append(line.dropFirst().trimmingCharacters(in: .whitespaces)) }
        }
        return out.filter { !$0.title.isEmpty }
    }

    /// after: 앞에서 이미 받아쓴 글. 이어서 쓸 때 사람번호를 맞추라고 마지막 몇 줄을 보여 준다.
    static func video(_ lang: String, after: [Segment] = []) -> String {
        "이 영상에서 사람들이 하는 말을 처음부터 끝까지 빠짐없이 그대로 받아쓰세요. 요약하거나 줄이지 마세요.\n- 언어: \(Lang.name(lang))\n- 문장 두세 개마다, 또는 말하는 사람이 바뀔 때마다 줄을 바꾸세요.\n- 줄마다 '[분:초] 사람번호: 말' 모양으로 쓰세요. 예: [03:12] 2: 안녕하세요.\n- 말한 사람이 하나뿐이면 번호는 1로 쓰세요. 다른 말은 쓰지 마세요."
            + (after.isEmpty ? "" : "\n- 영상의 앞부분은 이미 받아썼습니다. 아래는 그 마지막 줄들입니다. 사람번호를 이어서 쓰고, 아래의 말은 다시 쓰지 마세요.\n" + after.suffix(12).map { "[\(clock($0.start))] \($0.spk ?? 1): \($0.text)" }.joined(separator: "\n"))
    }
    static func readVideo(_ text: String) -> [Segment] {
        var out: [Segment] = []
        for line in text.split(separator: "\n") {
            guard let m = line.firstMatch(of: /^\s*\[?(?:(\d{1,2}):)?(\d{1,3}):(\d{2})\]?\s*(?:(?:참석자|화자)?\s*(\d{1,2})\s*[:：])?\s*(.+)$/) else { continue }
            func n(_ s: Substring?) -> Double { Double((s ?? "").compactMap(\.wholeNumberValue).reduce(0) { $0 * 10 + $1 }) }     // 전각 숫자로 답하기도 한다
            let t = n(m.1) * 3600 + n(m.2) * 60 + n(m.3)
            if !out.isEmpty { out[out.count - 1].end = max(out[out.count - 1].start, t) }
            out.append(Segment(start: t, end: t + 3, text: String(m.5), spk: m.4.flatMap { Int($0) }.flatMap { (1...99).contains($0) ? $0 : nil } ?? 1))
        }
        return out
    }

    /// 자주 나온 낱말 (목록의 작은 알약). 이름씨로 보이는 것만 골라 가나다순으로.
    /// 기기의 낱말 도구는 한국어 품사를 모르므로, 뒤에 붙은 조사로 이름씨인지 짐작한다.
    static func often(_ text: String, max count: Int = 9) -> [String] {
        // 이름씨 뒤에만 오는 조사와, 움직씨 끝과 헷갈리는 조사
        let sure = ["에서는", "에서도", "으로는", "이라고", "이라는", "에서", "으로", "에게", "까지", "부터", "이랑", "이나", "를", "을", "에", "의", "와", "과", "가"], loose = ["하고", "이라", "처럼", "보다", "은", "는", "이", "도", "로", "만", "랑"]
        let dull: Set<String> = ["근데", "요거", "보통", "만약", "미리", "거야", "잠깐", "그리고", "그래서", "그런데", "그러면", "그러니까", "그럼", "하지만", "이제", "정말", "그냥", "지금", "우리", "저희", "여러분", "여기", "거기", "저기", "이런", "그런", "저런", "어떤", "이거", "그거", "저거", "이것", "그것", "저것", "무엇", "누구", "모두", "모든", "다시", "새로", "서로", "바로", "따로", "아마", "너무", "아주", "매우", "조금", "많이", "같이", "함께", "제일", "가장", "약간", "진짜", "사실", "혹시", "일단", "우선", "먼저", "나중", "다음", "이번", "지난번", "저번", "오늘", "내일", "어제", "때문", "정도", "경우", "부분", "생각", "얘기", "이야기", "가지", "하나", "이상", "이하", "그때", "이때", "요즘", "아까", "여태", "계속", "자꾸", "항상", "언제", "어디", "얼마", "어떻게", "이렇게", "그렇게", "저렇게", "뭔가", "무슨", "그게", "이게", "저게", "그건", "이건", "내가", "네가", "제가", "자기", "본인", "그쪽", "이쪽", "저쪽", "그대", "역시", "벌써", "아직", "이미", "거의", "대충", "그만", "당연", "비슷", "필요", "가능", "중요", "관련", "위해", "대해", "통해", "따라", "the", "and", "you", "that", "this", "for", "are", "was", "with", "have", "but", "not", "they", "what", "our", "your", "can", "will"]
        // 조사처럼 끝나지만 통째로 이름씨인 것
        let whole: Set<String> = ["어린이", "젊은이", "고양이", "호랑이", "종이", "놀이", "높이", "길이", "깊이", "넓이", "나이", "차이", "아이", "먹이", "회의", "강의", "논의", "동의", "주의", "편의", "문의", "정의", "합의", "도로", "통로", "경로", "진로", "피로", "효과", "결과", "성과", "학과", "사과", "통과", "초과", "평가", "휴가", "국가", "작가", "물가", "전문가", "추가", "증가", "참가", "허가", "상가", "온도", "속도", "제도", "지도", "각도", "한도", "태도", "의도", "시도", "불만", "마을", "가을", "가게", "창고", "광고", "보고", "문서", "순서", "부서", "용지", "편지", "공지", "잡지"]
        func tail(_ c: Character) -> Int? { guard let v = c.unicodeScalars.first?.value, (0xAC00...0xD7A3).contains(v) else { return nil }; return Int(v - 0xAC00) % 28 } // 받침 번호 (0 은 없음)
        func fits(_ stem: Substring, _ e: String) -> Bool { // 받침에 맞는 조사인가
            guard let t = tail(stem.last!) else { return true }
            switch e.first! {
            case "을", "은", "과", "이": return t != 0
            case "으": return t != 0 && t != 8
            case "를", "는", "와", "가", "랑": return t == 0
            default: return e != "로" || t == 0 || t == 8
            }
        }
        var tally: [String: Int] = [:], known: [String: Int] = [:], bare: [String: Int] = [:]
        for w in text.lowercased().split(whereSeparator: { !$0.isLetter && !$0.isNumber }) {
            if w.allSatisfy(\.isNumber) || w.contains(where: { $0 == "없" || $0 == "것" || [6, 15, 20, 27].contains(tail($0)) }) { continue } // 받침 ㅆ ㄶ ㅀ ㅎ 은 이름씨에 거의 없다
            var s = String(w), mark = 0
            if !whole.contains(s) {
                func cut(_ list: [String]) -> String? { list.first { s.hasSuffix($0) && s.count - $0.count >= 2 && fits(s.dropLast($0.count), $0) } }
                if let e = cut(sure) { s = String(s.dropLast(e.count)); mark = 2 } else if let e = cut(loose) { s = String(s.dropLast(e.count)); mark = 1 }
                else if let i = s.indices.dropFirst(2).first(where: { "하해합할한함되돼된될됩".contains(s[$0]) }) { s = String(s[..<i]); mark = 1 }
            }
            if s.count > 3, s.hasSuffix("들") { s.removeLast() }
            if s.count < 2 || s.count > 12 || dull.contains(s) { continue }
            tally[s, default: 0] += 1
            if mark == 2 || whole.contains(s) { known[s, default: 0] += 1 } else if mark == 0 { bare[s, default: 0] += 1 }
        }
        let verbal = Set("게고서면며지나니까로히이가던든듯죠요다기할한된될인는은을를운른런떤려러도만에의와과아어여워")
        let good = tally.keys.filter { s in
            if s.first!.isASCII { return tally[s]! >= 2 }
            return known[s] != nil || (bare[s, default: 0] >= 2 && !verbal.contains(s.last!))
        }
        return good.sorted { (tally[$0]!, $1) > (tally[$1]!, $0) }.prefix(count).sorted()
    }
}

/// 다른 일꾼에게 넘겨도 되는, 기록에서 꺼낸 글
struct RecordText: Sendable {
    let id: String, title: String, date: String, people: String, memo: String, text: String, summary: String, doc: Bool, duration: Double, made: Double
    @MainActor init(_ r: Record) {
        id = r.id; title = r.title; date = r.date; people = r.people; memo = r.memo; text = r.script; summary = r.docs["summary"]?.text ?? ""; doc = r.isDoc; duration = r.duration; made = r.created
    }
}
