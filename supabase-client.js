/**
 * ==============================================================================
 * 연암공과대학교 커리어 멘토링 (GUT) - Supabase 클라이언트 & 데이터 헬퍼 모듈 (v2.0 견고성 강화)
 * ==============================================================================
 */

const SUPABASE_CONFIG = {
  url: 'https://xtoitqahgzlzyhiuvzdd.supabase.co',
  anonKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inh0b2l0cWFoZ3psenloaXV2emRkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTE3ODg5NTQsImV4cCI6MjEwNzM2NDk1NH0.iBhrQJN2S3Ccth4tMJwTo8y4RWUMnbqa6FhmrrQgA7w'
};

// 배포 전 테스트 데이터 로컬 캐시 1회 정리 (기존 테스트 브라우저의 localStorage 잔여 데이터 재업로드 방지)
const PROD_DATA_VERSION = '2026-11-19-clean-v1';
try {
  if (typeof localStorage !== 'undefined' && localStorage.getItem('yonam_data_version') !== PROD_DATA_VERSION) {
    localStorage.removeItem('yonam_mentoring_requests');
    localStorage.removeItem('yonam_mentor_answer_draft');
    localStorage.removeItem('yonam_mentor_answer_status');
    localStorage.removeItem('yonam_mentor_completed_answer');
    localStorage.removeItem('yonam_just_submitted');
    localStorage.removeItem('yonam_just_rejected');
    localStorage.setItem('yonam_data_version', PROD_DATA_VERSION);
  }
} catch (e) {}

let supabaseClient = null;

/**
 * Supabase 클라이언트 인스턴스 획득 (지연 로딩 및 재시도 보장)
 */
function getSupabase() {
  if (!supabaseClient && window.supabase && typeof window.supabase.createClient === 'function') {
    try {
      supabaseClient = window.supabase.createClient(SUPABASE_CONFIG.url, SUPABASE_CONFIG.anonKey);
    } catch (e) {
      console.warn('[Supabase] createClient 초기화 실패:', e);
    }
  }
  return supabaseClient;
}

// 최초 1회 초기화 시도
getSupabase();

/**
 * CDN 라이브러리 미동작 환경을 대비한 브라우저 표준 fetch 기반 직접 통신 헬퍼
 * (타임아웃 및 재시도 지원)
 */
async function fetchWithTimeout(url, options = {}, timeoutMs = 6000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function directSupabaseFetch(path, options = {}) {
  const url = `${SUPABASE_CONFIG.url}/rest/v1/${path}`;
  const headers = {
    'apikey': SUPABASE_CONFIG.anonKey,
    'Authorization': `Bearer ${SUPABASE_CONFIG.anonKey}`,
    'Content-Type': 'application/json',
    'Prefer': options.prefer || 'return=representation',
    ...(options.headers || {})
  };

  const fetchOpts = {
    method: options.method || 'GET',
    headers: headers,
    body: options.body ? JSON.stringify(options.body) : undefined
  };

  let lastError = null;
  const maxAttempts = options.retries !== undefined ? options.retries + 1 : 2;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const response = await fetchWithTimeout(url, fetchOpts, options.timeoutMs || 6000);

      if (!response.ok) {
        const errorText = await response.text();
        const err = new Error(`[Supabase REST Error ${response.status}]: ${errorText}`);
        err.status = response.status;
        if (response.status === 521 || response.status === 503 || response.status === 502) {
          err.isServerDown = true;
        }
        throw err;
      }

      const contentType = response.headers.get('content-type');
      if (contentType && contentType.includes('application/json')) {
        return await response.json();
      }
      return null;
    } catch (e) {
      lastError = e;
      if (attempt < maxAttempts) {
        await new Promise(r => setTimeout(r, 400));
      }
    }
  }

  throw lastError;
}

/**
 * 클라우드 DB 연결 상태 확인 헬퍼
 * @returns {Promise<{ok: boolean, status: string, message: string}>}
 */
async function dbCheckHealth() {
  try {
    const url = `${SUPABASE_CONFIG.url}/rest/v1/mentors?select=id&limit=1`;
    const response = await fetchWithTimeout(url, {
      method: 'GET',
      headers: {
        'apikey': SUPABASE_CONFIG.anonKey,
        'Authorization': `Bearer ${SUPABASE_CONFIG.anonKey}`
      }
    }, 4500);

    if (response.ok) {
      return { ok: true, status: 'connected', message: 'Supabase 클라우드 DB 정상 연결됨' };
    }
    if (response.status === 521 || response.status === 503) {
      return {
        ok: false,
        status: 'paused',
        message: '현재 Supabase 클라우드 DB 프로젝트가 일시정지(Paused) 상태입니다. Supabase 대시보드에서 [Restore project]를 실행해 주세요.'
      };
    }
    return {
      ok: false,
      status: 'error',
      message: `Supabase 서버 응답 오류 (HTTP ${response.status})`
    };
  } catch (e) {
    return {
      ok: false,
      status: 'offline',
      message: '클라우드 DB 서버에 연결할 수 없습니다. Supabase 프로젝트 활성 상태(Paused 여부)를 확인해 주세요.'
    };
  }
}

/**
 * 멘토 기본 로고/아바타 매핑
 */
const DEFAULT_COMPANY_LOGOS = {
  "SK하이닉스": "https://search.pstatic.net/common/?src=http%3A%2F%2Fimgnews.naver.net%2Fimage%2F5095%2F2026%2F06%2F17%2F0001042880_001_20260617102611766.png&type=sc960_832",
  "현대위아": "https://search.pstatic.net/common/?src=http%3A%2F%2Fimgnews.naver.net%2Fimage%2F417%2F2021%2F03%2F30%2F0000675485_001_20210330113000460.png&type=sc960_832",
  "한화에어로스페이스": "https://search.pstatic.net/common/?src=http%3A%2F%2Fblogfiles.naver.net%2FMjAyNjA2MTdfMTgz%2FMDAxNzgxNjY5MzU3NTkx.2dcOiJGao15o3EMC7qMkepGLvlmQI2ZiXFiEGRu_qDUg.ivMoi7f6T8JLZseNy-9T-5FgWOU1c7rimawLadzEhn4g.PNG%2F6fe307c3-0ff7-48f6-bd47-b15c830316a9.png&type=sc960_832",
  "부산도시가스": "https://search.pstatic.net/common/?src=http%3A%2F%2Fblogfiles.naver.net%2FMjAyNTEwMjNfNjcg%2FMDAxNzYxMjA3MjMxNzgz.nx94CNBTS3R8WZuvcHNO4tigu4F-VdA6vwVAgrLV8xUg.9SKqvfiJZwPjAR6N7gvaPb5z15H9C1mntffRzVKGKIUg.PNG%2F%25BA%25CE%25BB%25EA%25B5%25B5%25BD%25C3%25B0%25A1%25BD%25BA_%25C3%25A4%25BF%25EB%25BD%25E6%25B3%25D7%25C0%25CF.png&type=sc960_832"
};

/**
 * 1. 멘토 목록 조회
 */
async function dbGetMentors() {
  let data = null;

  // 빠른 응답과 타임아웃 보장을 위해 directSupabaseFetch 우선 시도
  try {
    data = await directSupabaseFetch('mentors?select=*&order=id.asc', { timeoutMs: 4500, retries: 1 });
  } catch (e) {
    console.warn('[Supabase] directFetch mentors 실패:', e);
  }

  if (!data) {
    const client = getSupabase();
    try {
      if (client) {
        const res = await client.from('mentors').select('*').order('id', { ascending: true });
        if (!res.error) data = res.data;
      }
    } catch (e) {
      console.warn('[Supabase] client.from(mentors) 실패:', e);
    }
  }

  if (data && data.length > 0) {
    // 만약 클라우드 DB에 이전 이름('강동현')이 남아있다면 '양동훈'으로 백그라운드 자동 업데이트
    const oldMentor = data.find(m => m.id === 1 && m.name === '강동현');
    if (oldMentor) {
      directSupabaseFetch('mentors?id=eq.1', {
        method: 'PATCH',
        body: { name: '양동훈' },
        timeoutMs: 3500,
        retries: 0
      }).catch(() => {});
    }

    return data.map(m => ({
      id: m.id,
      name: (m.id === 1 || m.name === '강동현') ? '양동훈' : m.name,
      company: m.company,
      role: m.role_department,
      category: m.category,
      avatar: m.avatar_url || DEFAULT_COMPANY_LOGOS[m.company] || 'logo.png',
      isVerified: m.is_verified,
      tags: Array.isArray(m.tags) ? m.tags : (typeof m.tags === 'string' ? JSON.parse(m.tags) : []),
      bio: m.bio,
      specs: m.specs,
      strategy: m.strategy,
      advice: m.advice
    }));
  }
  return [];
}

/**
 * 2. 특정 멘토 상세 조회
 */
async function dbGetMentorById(mentorId) {
  const list = await dbGetMentors();
  return list.find(m => String(m.id) === String(mentorId)) || null;
}

/**
 * 3. 멘토링 요청(질문) 목록 조회 (답변 정보 조인 포함)
 */
async function dbGetRequests(filterMentorId = 'ALL', filterStatus = 'ALL', searchQuery = '') {
  let data = null;

  // 1) Direct REST Fetch 방식 (타임아웃 및 재시도 보장)
  try {
    let qs = 'mentoring_requests?select=id,mentor_id,student_id,student_name,department,grade,effort,q1,q2,status,applied_at,created_at,mentors(id,name,company,role_department,avatar_url),mentoring_answers(id,q1_answer,q2_answer,cheer_message,content,draft,reject_reason_type,reject_reason_text,completed_at,rejected_at,created_at)&order=created_at.desc';
    if (filterMentorId && filterMentorId !== 'ALL') {
      qs += `&mentor_id=eq.${encodeURIComponent(filterMentorId)}`;
    }
    if (filterStatus && filterStatus !== 'ALL') {
      qs += `&status=eq.${encodeURIComponent(filterStatus)}`;
    }
    data = await directSupabaseFetch(qs, { timeoutMs: 5500, retries: 1 });
  } catch (e) {
    console.warn('[Supabase] directFetch requests 실패, client 폴백 시도:', e);
  }

  // 2) Supabase JS Client 방식 Fallback
  if (!data) {
    const client = getSupabase();
    try {
      if (client) {
        let query = client
          .from('mentoring_requests')
          .select(`
            id,
            mentor_id,
            student_id,
            student_name,
            department,
            grade,
            effort,
            q1,
            q2,
            status,
            applied_at,
            created_at,
            mentors ( id, name, company, role_department, avatar_url ),
            mentoring_answers ( id, q1_answer, q2_answer, cheer_message, content, draft, reject_reason_type, reject_reason_text, completed_at, rejected_at, created_at )
          `)
          .order('created_at', { ascending: false });

        if (filterMentorId && filterMentorId !== 'ALL') {
          query = query.eq('mentor_id', Number(filterMentorId));
        }
        if (filterStatus && filterStatus !== 'ALL') {
          query = query.eq('status', filterStatus);
        }

        const res = await query;
        if (!res.error) data = res.data;
      }
    } catch (e) {
      console.warn('[Supabase] client.from(mentoring_requests) 실패:', e);
    }
  }

  if (Array.isArray(data)) {
    let items = data.map(r => {
      const mentorObj = r.mentors || {};
      
      // 1:1 관계일 때 Supabase는 단일 객체 또는 배열로 응답하므로 둘 다 안전하게 지원
      let answerObj = null;
      if (Array.isArray(r.mentoring_answers)) {
        answerObj = r.mentoring_answers.length > 0 ? r.mentoring_answers[0] : null;
      } else if (r.mentoring_answers && typeof r.mentoring_answers === 'object') {
        answerObj = r.mentoring_answers;
      }
      
      const appliedDate = r.applied_at ? new Date(r.applied_at) : new Date(r.created_at);
      const appliedDateStr = `${appliedDate.getFullYear()}.${String(appliedDate.getMonth() + 1).padStart(2, '0')}.${String(appliedDate.getDate()).padStart(2, '0')} 접수`;

      let formattedAnswer = null;
      if (answerObj && (r.status === 'completed' || answerObj.completed_at || answerObj.q1_answer || answerObj.content)) {
        const completedDate = answerObj.completed_at ? new Date(answerObj.completed_at) : new Date(answerObj.created_at || Date.now());
        const compDateStr = `${completedDate.getFullYear()}.${String(completedDate.getMonth() + 1).padStart(2, '0')}.${String(completedDate.getDate()).padStart(2, '0')}`;
        
        let q1Text = answerObj.q1_answer || '';
        let q2Text = answerObj.q2_answer || '';
        let cheerText = answerObj.cheer_message || '';

        // content 문자열이 있고 개별 컬럼이 비어있다면 정규식 파싱 시도
        if (!q1Text && answerObj.content) {
          const content = answerObj.content;
          const q1Match = content.match(/\[질문 1 답변\]\s*([\s\S]*?)(?=\n\n\[질문 2 답변\]|\n\n\[응원 한마디\]|$)/);
          const q2Match = content.match(/\[질문 2 답변\]\s*([\s\S]*?)(?=\n\n\[응원 한마디\]|$)/);
          const cheerMatch = content.match(/\[응원 한마디\]\s*([\s\S]*?)$/);
          if (q1Match) q1Text = q1Match[1].trim();
          else q1Text = content;
          if (q2Match) q2Text = q2Match[1].trim();
          if (cheerMatch) cheerText = cheerMatch[1].trim();
        }

        formattedAnswer = {
          date: compDateStr,
          q1: q1Text,
          q2: q2Text,
          cheer: cheerText,
          content: answerObj.content || q1Text
        };
      }

      // 거절 사유 정제 (인코딩 깨짐 방어)
      const REJECT_REASON_MAP = {
        schedule: '현재 개인 일정 및 직무 업무 과중으로 답변이 어렵습니다.',
        domain: '요청하신 질문 분야가 본인의 세부 전공/경력과 차이가 있습니다.',
        other: '기타 개인 사유로 부득이하게 답변이 어려운 점 양해 부탁드립니다.'
      };
      const rejectType = answerObj ? answerObj.reject_reason_type : null;
      let cleanRejectReason = answerObj ? answerObj.reject_reason_text : null;
      if (cleanRejectReason && (cleanRejectReason.includes('?') || cleanRejectReason.trim().length < 5)) {
        cleanRejectReason = REJECT_REASON_MAP[rejectType] || REJECT_REASON_MAP.schedule;
      } else if (!cleanRejectReason && r.status === 'rejected') {
        cleanRejectReason = REJECT_REASON_MAP[rejectType] || REJECT_REASON_MAP.schedule;
      }

      const rawMentorName = mentorObj.name || '동문 멘토';
      return {
        id: r.id,
        mentorId: r.mentor_id,
        mentorName: (r.mentor_id === 1 || rawMentorName === '강동현') ? '양동훈' : rawMentorName,
        mentorCompany: mentorObj.company || '연암공과대학교',
        mentorRole: mentorObj.role_department || '',
        mentorAvatar: mentorObj.avatar_url || DEFAULT_COMPANY_LOGOS[mentorObj.company] || 'logo.png',
        studentName: r.student_name,
        department: r.department,
        grade: r.grade || '2학년',
        studentId: r.student_id,
        status: r.status,
        appliedAt: appliedDateStr,
        effort: r.effort,
        q1: r.q1,
        q2: r.q2 || '',
        answer: formattedAnswer,
        draft: answerObj ? answerObj.draft : null,
        rejectReasonType: rejectType,
        rejectReason: cleanRejectReason,
        rejectedAt: answerObj && answerObj.rejected_at ? answerObj.rejected_at : null
      };
    });

    if (searchQuery) {
      const queryLower = searchQuery.toLowerCase();
      items = items.filter(item => {
        const searchPool = [
          item.mentorName,
          item.mentorCompany,
          item.studentName,
          item.department,
          item.effort,
          item.q1,
          item.q2
        ].join(' ').toLowerCase();
        return searchPool.includes(queryLower);
      });
    }

    return items;
  }

  return null;
}

/**
 * 4. 1:1 멘토링 요청(질문) 등록
 */
async function dbCreateRequest(newReq) {
  // 학번 8자리 제약조건(VARCHAR(8)) 및 필수 필드 안전 보장
  const safeStudentId = String(newReq.studentId || '20241234').replace(/[^0-9]/g, '').slice(0, 8) || '20241234';
  const payload = {
    id: newReq.id || ('req-' + Date.now()),
    mentor_id: Number(newReq.mentorId) || 1,
    student_id: safeStudentId,
    student_name: newReq.studentName || '김철수',
    department: newReq.department || '기계공학과',
    grade: newReq.grade || '2학년',
    effort: newReq.effort || '',
    q1: newReq.q1 || '',
    q2: newReq.q2 || '',
    status: 'pending',
    applied_at: new Date().toISOString()
  };

  // 1) Direct REST Fetch 우선 시도 (빠른 타임아웃 및 명확한 에러 감지)
  try {
    const res = await directSupabaseFetch('mentoring_requests', {
      method: 'POST',
      body: payload,
      timeoutMs: 6000,
      retries: 1
    });
    return Array.isArray(res) ? res[0] : payload;
  } catch (e) {
    console.warn('[Supabase] directFetch insert 실패, client 시도:', e);
    const client = getSupabase();
    if (client) {
      const res = await client.from('mentoring_requests').insert([payload]).select();
      if (!res.error && res.data) {
        return res.data[0];
      }
    }
    throw e;
  }
}

/**
 * 4-1. 로컬 스토리지에만 저장된 미동기화 질문을 클라우드 DB로 자동 업로드 동기화
 */
async function dbSyncPendingLocalRequests(localItems, liveItems) {
  if (!Array.isArray(localItems) || localItems.length === 0) return false;
  const liveIds = new Set((liveItems || []).map(i => String(i.id)));
  let syncedAny = false;

  for (const item of localItems) {
    if (!item || !item.unsyncedLocal) continue;
    const strId = String(item.id);
    if (['req-1', 'req-2', 'req-3', 'req-4', 'req-5'].includes(strId)) continue;
    if (!liveIds.has(strId)) {
      try {
        await dbCreateRequest(item);
        item.unsyncedLocal = false;
        syncedAny = true;
      } catch (e) {
        console.warn('[Supabase] 미동기화 로컬 질문 자동 업로드 실패:', strId, e);
      }
    }
  }
  return syncedAny;
}

/**
 * 4-2. 1:1 멘토링 요청(질문) 수정 (학생 본인 글 수정)
 */
async function dbUpdateRequest(requestId, updateData) {
  if (!requestId) throw new Error('수정할 요청 ID가 없습니다.');

  const payload = {};
  if (updateData.mentorId !== undefined) payload.mentor_id = Number(updateData.mentorId);
  if (updateData.effort !== undefined) payload.effort = updateData.effort;
  if (updateData.q1 !== undefined) payload.q1 = updateData.q1;
  if (updateData.q2 !== undefined) payload.q2 = updateData.q2;

  try {
    const res = await directSupabaseFetch(`mentoring_requests?id=eq.${encodeURIComponent(requestId)}`, {
      method: 'PATCH',
      body: payload,
      timeoutMs: 6000,
      retries: 1
    });
    return Array.isArray(res) ? res[0] : payload;
  } catch (e) {
    console.warn('[Supabase] directFetch update 실패, client 시도:', e);
    const client = getSupabase();
    if (client) {
      const res = await client
        .from('mentoring_requests')
        .update(payload)
        .eq('id', requestId)
        .select();
      if (!res.error && res.data) {
        return res.data[0];
      }
      if (res.error) throw res.error;
    }
    throw e;
  }
}

/**
 * 4-3. 1:1 멘토링 요청(질문) 삭제 (학생 본인 글 삭제)
 */
async function dbDeleteRequest(requestId) {
  if (!requestId) throw new Error('삭제할 요청 ID가 없습니다.');

  try {
    await directSupabaseFetch(`mentoring_requests?id=eq.${encodeURIComponent(requestId)}`, {
      method: 'DELETE',
      timeoutMs: 6000,
      retries: 1
    });
    return true;
  } catch (e) {
    console.warn('[Supabase] directFetch delete 실패, client 시도:', e);
    const client = getSupabase();
    if (client) {
      const res = await client
        .from('mentoring_requests')
        .delete()
        .eq('id', requestId);
      if (!res.error) {
        return true;
      }
      throw res.error;
    }
    throw e;
  }
}

/**
 * 5. 멘토 답변 임시 저장
 */
async function dbSaveDraft(requestId, mentorId, draftData) {
  const nowIso = new Date().toISOString();
  const answerPayload = {
    request_id: requestId,
    mentor_id: Number(mentorId),
    draft: draftData,
    updated_at: nowIso
  };

  await directSupabaseFetch('mentoring_answers?on_conflict=request_id', {
    method: 'POST',
    prefer: 'resolution=merge-duplicates',
    body: answerPayload,
    timeoutMs: 6000,
    retries: 1
  });
  await directSupabaseFetch(`mentoring_requests?id=eq.${encodeURIComponent(requestId)}`, {
    method: 'PATCH',
    body: { status: 'in_progress' },
    timeoutMs: 6000,
    retries: 1
  });

  return true;
}

/**
 * 6. 멘토 최종 답변 등록 완료
 */
async function dbSubmitFinalAnswer(requestId, mentorId, answerData) {
  const nowIso = new Date().toISOString();
  const compiledContent = [
    `[질문 1 답변]\n${answerData.q1 || ''}`,
    answerData.q2 ? `\n\n[질문 2 답변]\n${answerData.q2}` : '',
    answerData.cheer ? `\n\n[응원 한마디]\n${answerData.cheer}` : ''
  ].join('');

  const answerPayload = {
    request_id: requestId,
    mentor_id: Number(mentorId),
    q1_answer: answerData.q1 || '',
    q2_answer: answerData.q2 || '',
    cheer_message: answerData.cheer || '',
    content: compiledContent,
    draft: null,
    completed_at: nowIso,
    updated_at: nowIso
  };

  await directSupabaseFetch('mentoring_answers?on_conflict=request_id', {
    method: 'POST',
    prefer: 'resolution=merge-duplicates',
    body: answerPayload,
    timeoutMs: 6000,
    retries: 1
  });
  await directSupabaseFetch(`mentoring_requests?id=eq.${encodeURIComponent(requestId)}`, {
    method: 'PATCH',
    body: { status: 'completed' },
    timeoutMs: 6000,
    retries: 1
  });

  return true;
}

/**
 * 7. 멘토 질문 정중히 거절
 */
async function dbRejectRequest(requestId, mentorId, reasonType, reasonText) {
  const nowIso = new Date().toISOString();
  const answerPayload = {
    request_id: requestId,
    mentor_id: Number(mentorId),
    content: `[멘토링 요청 정중 거절]\n사유: ${reasonText}`,
    q1_answer: '',
    q2_answer: '',
    cheer_message: '',
    reject_reason_type: reasonType,
    reject_reason_text: reasonText,
    rejected_at: nowIso,
    updated_at: nowIso
  };

  await directSupabaseFetch('mentoring_answers?on_conflict=request_id', {
    method: 'POST',
    prefer: 'resolution=merge-duplicates',
    body: answerPayload,
    timeoutMs: 6000,
    retries: 1
  });

  await directSupabaseFetch(`mentoring_requests?id=eq.${encodeURIComponent(requestId)}`, {
    method: 'PATCH',
    body: { status: 'rejected' },
    timeoutMs: 6000,
    retries: 1
  });

  return true;
}

/**
 * 8. 사용자(회원) 로그인 / 등록 (백그라운드 비차단 실행)
 */
async function dbUpsertUser(user) {
  if (!user) return;
  const payload = {
    student_id: String(user.studentId),
    name: user.name,
    department: user.major || user.department,
    role: user.role === 'mentor' ? 'MENTOR' : 'MENTEE',
    grade: user.grade || '2학년'
  };

  try {
    await directSupabaseFetch('users?on_conflict=student_id', {
      method: 'POST',
      prefer: 'resolution=merge-duplicates',
      body: payload,
      timeoutMs: 3500,
      retries: 0
    });
  } catch (e) {
    console.warn('[Supabase] dbUpsertUser 백그라운드 동기화 생략:', e.message);
  }
}

/**
 * 9. 실시간 변경사항 구독 (Realtime)
 */
function dbSubscribeMentoring(onUpdateCallback) {
  const client = getSupabase();
  if (!client || typeof onUpdateCallback !== 'function') return null;

  try {
    return client
      .channel('public:mentoring_changes')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'mentoring_requests' }, () => {
        onUpdateCallback();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'mentoring_answers' }, () => {
        onUpdateCallback();
      })
      .subscribe();
  } catch (e) {
    console.warn('[Supabase] Realtime 구독 실패:', e);
    return null;
  }
}

/**
 * 10. 4명의 동문 멘토 인증 정보 (평문 비밀번호 제거, 멘토별 솔트 + 1,000회 반복 SHA-256 해시 저장)
 */
const MENTOR_AUTH_SALT = 'yonam-gut-mentor-v1';
const MENTOR_HASH_ROUNDS = 1000;
const MENTOR_MAX_LOGIN_ATTEMPTS = 5;
const MENTOR_LOCKOUT_MS = 5 * 60 * 1000; // 5분 잠금
const MENTOR_LOCKOUT_STORAGE_KEY = 'yonam_mentor_login_guard';
const USER_SESSION_STORAGE_KEY = 'yonam_user';
const USER_SESSION_TTL_MS = 2 * 60 * 60 * 1000; // 공용 PC 보안: 2시간 자동 만료

const MENTOR_AUTH_LIST = [
  {
    id: 1,
    name: '양동훈',
    company: 'SK하이닉스',
    role: 'Maintenance (설비보전)',
    email: 'mentor1@yonam.ac.kr',
    department: '기계공학과',
    studentId: '12345678',
    passwordHash: '39e9741c8de9d620f3299377fdc1fd590ad5784d8a99e6f7040f0103d4978161',
    avatar: 'https://search.pstatic.net/common/?src=http%3A%2F%2Fimgnews.naver.net%2Fimage%2F5095%2F2026%2F06%2F17%2F0001042880_001_20260617102611766.png&type=sc960_832'
  },
  {
    id: 2,
    name: '박성용',
    company: '현대위아',
    role: '등속생산팀 가공3반',
    email: 'mentor2@yonam.ac.kr',
    department: '기계공학과',
    studentId: '12345679',
    passwordHash: '5baac9cb967ed0b853077951be4d225b47cc21213957057b90bc7489eb2d240a',
    avatar: 'https://search.pstatic.net/common/?src=http%3A%2F%2Fimgnews.naver.net%2Fimage%2F417%2F2021%2F03%2F30%2F0000675485_001_20210330113000460.png&type=sc960_832'
  },
  {
    id: 3,
    name: '황문재',
    company: '한화에어로스페이스',
    role: '협력사품질1팀',
    email: 'mentor3@yonam.ac.kr',
    department: '기계공학과',
    studentId: '12345680',
    passwordHash: '962117c5ede03d13577663686ef49ef43d0af73fb81c2b18bca4ebb6e9096384',
    avatar: 'https://search.pstatic.net/common/?src=http%3A%2F%2Fblogfiles.naver.net%2FMjAyNjA2MTdfMTgz%2FMDAxNzgxNjY5MzU3NTkx.2dcOiJGao15o3EMC7qMkepGLvlmQI2ZiXFiEGRu_qDUg.ivMoi7f6T8JLZseNy-9T-5FgWOU1c7rimawLadzEhn4g.PNG%2F6fe307c3-0ff7-48f6-bd47-b15c830316a9.png&type=sc960_832'
  },
  {
    id: 4,
    name: '김종민',
    company: '부산도시가스',
    role: '안전관리실 종합상황팀 주임',
    email: 'mentor4@yonam.ac.kr',
    department: '스마트전기전자공학과',
    studentId: '12345681',
    passwordHash: 'f97c5fb8e750d7e2a4d03618a626619df2fb6011bbb0ae72e64de57ed7ac23e5',
    avatar: 'https://search.pstatic.net/common/?src=http%3A%2F%2Fblogfiles.naver.net%2FMjAyNTEwMjNfNjcg%2FMDAxNzYxMjA3MjMxNzgz.nx94CNBTS3R8WZuvcHNO4tigu4F-VdA6vwVAgrLV8xUg.9SKqvfiJZwPjAR6N7gvaPb5z15H9C1mntffRzVKGKIUg.PNG%2F%25BA%25CE%25BB%25EA%25B5%25B5%25BD%25C3%25B0%25A1%25BD%25BA_%25C3%25A4%25BF%25EB%25BD%25E6%25B3%25D7%25C0%25CF.png&type=sc960_832'
  }
];

/**
 * XSS 방어용 공통 HTML 이스케이프 헬퍼
 */
function securityEscapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * FIPS 180-4 표준 SHA-256 (Web Crypto 미지원/file:// 환경 폴백용)
 */
const _SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
];

function _sha256FallbackBytes(inputBytes) {
  const len = inputBytes.length;
  const bitLenHi = Math.floor(len / 0x20000000);
  const bitLenLo = (len << 3) >>> 0;
  const paddedLen = (((len + 9 + 63) >> 6) << 6);
  const msg = new Uint8Array(paddedLen);
  msg.set(inputBytes);
  msg[len] = 0x80;
  const view = new DataView(msg.buffer);
  view.setUint32(paddedLen - 8, bitLenHi, false);
  view.setUint32(paddedLen - 4, bitLenLo, false);

  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3);
      const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ ((~e) & g);
      const temp1 = (h + S1 + ch + _SHA256_K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, h0, false); outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false); outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false); outView.setUint32(20, h5, false);
  outView.setUint32(24, h6, false); outView.setUint32(28, h7, false);
  return out;
}

function _bytesToHex(bytes) {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

function _utf8ToBytes(str) {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(str);
  }
  const encoded = unescape(encodeURIComponent(str));
  const out = new Uint8Array(encoded.length);
  for (let i = 0; i < encoded.length; i++) out[i] = encoded.charCodeAt(i);
  return out;
}

async function hashMentorPassword(mentorId, password) {
  let buf = _utf8ToBytes(`${MENTOR_AUTH_SALT}:${mentorId}:${password}`);
  const useSubtle = typeof crypto !== 'undefined' && crypto.subtle && typeof crypto.subtle.digest === 'function';
  if (useSubtle) {
    try {
      for (let i = 0; i < MENTOR_HASH_ROUNDS; i++) {
        const digest = await crypto.subtle.digest('SHA-256', buf);
        buf = new Uint8Array(digest);
      }
      return _bytesToHex(buf);
    } catch (e) {
      // 비보안 컨텍스트 등 Web Crypto 실패 시 표준 폴백 사용
      buf = _utf8ToBytes(`${MENTOR_AUTH_SALT}:${mentorId}:${password}`);
    }
  }
  for (let i = 0; i < MENTOR_HASH_ROUNDS; i++) {
    buf = _sha256FallbackBytes(buf);
  }
  return _bytesToHex(buf);
}

function timingSafeEqualStr(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * 멘토 로그인 무차별 대입 방어 (5회 연속 실패 시 5분 잠금)
 */
function _readLoginGuardMap() {
  try {
    const raw = localStorage.getItem(MENTOR_LOCKOUT_STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch (e) {
    return {};
  }
}

function _writeLoginGuardMap(map) {
  try {
    localStorage.setItem(MENTOR_LOCKOUT_STORAGE_KEY, JSON.stringify(map));
  } catch (e) {}
}

function checkMentorLockout(mentorId) {
  const key = `m_${mentorId}`;
  const map = _readLoginGuardMap();
  const entry = map[key];
  if (!entry || !entry.lockedUntil) return { locked: false, remainingMs: 0 };
  const remainingMs = entry.lockedUntil - Date.now();
  if (remainingMs > 0) {
    return { locked: true, remainingMs };
  }
  delete map[key];
  _writeLoginGuardMap(map);
  return { locked: false, remainingMs: 0 };
}

function recordMentorLoginFailure(mentorId) {
  const key = `m_${mentorId}`;
  const map = _readLoginGuardMap();
  const entry = map[key] || { count: 0, lockedUntil: 0 };
  entry.count = (entry.count || 0) + 1;
  if (entry.count >= MENTOR_MAX_LOGIN_ATTEMPTS) {
    entry.lockedUntil = Date.now() + MENTOR_LOCKOUT_MS;
  }
  map[key] = entry;
  _writeLoginGuardMap(map);
  return entry;
}

function clearMentorLoginFailures(mentorId) {
  const key = `m_${mentorId}`;
  const map = _readLoginGuardMap();
  if (map[key]) {
    delete map[key];
    _writeLoginGuardMap(map);
  }
}

/**
 * 세션 무결성 토큰 생성 및 공용 PC 자동 만료(2시간) 세션 관리
 */
function _computeMentorSessionToken(mentorId, loginAt, expiresAt) {
  const mentor = MENTOR_AUTH_LIST.find(m => String(m.id) === String(mentorId));
  if (!mentor) return '';
  const payload = `${MENTOR_AUTH_SALT}:session:${mentor.id}:${loginAt}:${expiresAt}:${mentor.passwordHash.slice(0, 16)}`;
  return _bytesToHex(_sha256FallbackBytes(_utf8ToBytes(payload)));
}

function saveUserSession(user) {
  if (!user || typeof user !== 'object') return null;
  const now = Date.now();
  const expiresAt = now + USER_SESSION_TTL_MS;
  const sessionObj = {
    ...user,
    loginAt: now,
    expiresAt: expiresAt
  };
  if (sessionObj.role === 'mentor') {
    const mId = sessionObj.mentorId || sessionObj.id;
    sessionObj.sessionToken = _computeMentorSessionToken(mId, now, expiresAt);
  }
  try {
    localStorage.setItem(USER_SESSION_STORAGE_KEY, JSON.stringify(sessionObj));
  } catch (e) {}
  return sessionObj;
}

function clearUserSession() {
  try {
    localStorage.removeItem(USER_SESSION_STORAGE_KEY);
  } catch (e) {}
}

function getValidUserSession() {
  try {
    const raw = localStorage.getItem(USER_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const user = JSON.parse(raw);
    if (!user || typeof user !== 'object' || !user.role) {
      clearUserSession();
      return null;
    }

    const now = Date.now();

    // 만료 시간 검사 (공용 PC 세션 방치 방지)
    if (user.expiresAt && now > Number(user.expiresAt)) {
      clearUserSession();
      return null;
    }

    // 멘토 세션은 반드시 서명 토큰 및 허용된 멘토 ID 검증
    if (user.role === 'mentor') {
      const mId = user.mentorId || user.id;
      const mentor = MENTOR_AUTH_LIST.find(m => String(m.id) === String(mId));
      if (!mentor || !user.loginAt || !user.expiresAt || !user.sessionToken) {
        clearUserSession();
        return null;
      }
      const expectedToken = _computeMentorSessionToken(mentor.id, user.loginAt, user.expiresAt);
      if (!timingSafeEqualStr(String(user.sessionToken), expectedToken)) {
        clearUserSession();
        return null;
      }
      if (user.id === 1 || user.mentorId === 1 || user.name === '강동현') {
        user.name = '양동훈';
      }
      return user;
    }

    // 학생(멘티) 세션 검증: 8자리 학번 및 이름 필수
    if (user.role === 'mentee') {
      const stuId = user.studentId ? String(user.studentId).trim() : '';
      const stuName = user.name ? String(user.name).trim() : '';
      if (!/^\d{8}$/.test(stuId) || !stuName) {
        clearUserSession();
        return null;
      }
      // 기존 레거시 학생 세션에는 만료 시간 부여
      if (!user.expiresAt) {
        return saveUserSession(user);
      }
      return user;
    }

    clearUserSession();
    return null;
  } catch (e) {
    clearUserSession();
    return null;
  }
}

/**
 * 11. 멘토 로그인 (솔트+1,000회 SHA-256 해시 검증, 테스트용 약한 비밀번호 제거, 5회 실패 잠금)
 */
async function dbMentorLogin(mentorId, password) {
  const mentor = MENTOR_AUTH_LIST.find(m => String(m.id) === String(mentorId));
  if (!mentor) {
    throw new Error('선택하신 멘토 정보를 찾을 수 없습니다.');
  }

  // 1) 무차별 대입 시도 잠금 여부 확인
  const lockStatus = checkMentorLockout(mentor.id);
  if (lockStatus.locked) {
    const totalSec = Math.ceil(lockStatus.remainingMs / 1000);
    const min = Math.floor(totalSec / 60);
    const sec = totalSec % 60;
    const timeStr = min > 0 ? `${min}분 ${sec}초` : `${sec}초`;
    throw new Error(`비밀번호를 ${MENTOR_MAX_LOGIN_ATTEMPTS}회 연속 잘못 입력하여 보안상 ${timeStr} 동안 로그인이 제한됩니다.`);
  }

  const cleanPwd = typeof password === 'string' ? password.trim() : '';
  if (cleanPwd.length === 0) {
    throw new Error('멘토 비밀번호를 입력해 주세요.');
  }

  // 2) 대소문자 구분 엄격 해시 검증 (기존 테스트용 우회 비밀번호 완전 차단)
  const inputHash = await hashMentorPassword(mentor.id, cleanPwd);
  if (!timingSafeEqualStr(inputHash, mentor.passwordHash)) {
    const failState = recordMentorLoginFailure(mentor.id);
    const remaining = Math.max(0, MENTOR_MAX_LOGIN_ATTEMPTS - failState.count);
    if (remaining === 0) {
      throw new Error(`비밀번호를 ${MENTOR_MAX_LOGIN_ATTEMPTS}회 연속 잘못 입력하여 5분 동안 로그인이 제한됩니다.`);
    }
    throw new Error(`비밀번호가 일치하지 않습니다. (남은 시도 횟수: ${remaining}회)`);
  }

  // 3) 로그인 성공: 실패 횟수 초기화 및 서명된 세션 객체 생성
  clearMentorLoginFailures(mentor.id);

  const mentorUser = {
    role: 'mentor',
    id: mentor.id,
    mentorId: mentor.id,
    name: mentor.name,
    company: mentor.company,
    roleTitle: mentor.role,
    major: mentor.department,
    department: mentor.department,
    studentId: mentor.studentId,
    email: mentor.email,
    authUserId: null,
    avatar: mentor.avatar
  };

  const signedSession = saveUserSession(mentorUser) || mentorUser;

  // 중요: users 테이블 동기화를 비동기(Non-blocking)로 실행
  dbUpsertUser(signedSession).catch(() => {});

  return {
    user: signedSession,
    auth: null
  };
}

/**
 * 12. Supabase Auth 로그아웃
 */
async function dbLogout() {
  const client = getSupabase();
  if (client && client.auth) {
    try {
      await client.auth.signOut();
    } catch (e) {
      console.warn('[Supabase Auth] signOut 에러:', e);
    }
  }
}

/**
 * 13. Supabase Auth 현재 세션 조회
 */
async function dbGetAuthSession() {
  const client = getSupabase();
  if (client && client.auth) {
    try {
      const { data } = await client.auth.getSession();
      return data ? data.session : null;
    } catch (e) {
      return null;
    }
  }
  return null;
}

