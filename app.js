// ===== 使用設定檔 =====
firebase.initializeApp(CONFIG.firebase);
const db = firebase.firestore();

const ADMIN_PASSWORD = CONFIG.adminPassword;
const SUPER_ADMIN_PASSWORD = CONFIG.superAdminPassword;

// ===== 家庭成員 - 從 Firestore 載入 =====
let familyGroups = [];
let memberById = {};
let memberNameById = {};

// 預設家庭結構（首次使用時會存入 Firestore）
const defaultFamilyGroups = CONFIG.defaultFamilyGroups;

function buildMemberLookup() {
    memberById = {};
    memberNameById = {};
    familyGroups.forEach(g => {
        g.members.forEach(m => {
            memberById[m.id] = m;
            memberNameById[m.id] = m.name;
        });
    });
}

async function loadFamilyGroups() {
    try {
        const doc = await db.collection('shared').doc('familyGroups').get();
        if (doc.exists) {
            familyGroups = doc.data().groups || [];
        } else {
            // 首次使用，存入預設值
            familyGroups = defaultFamilyGroups;
            await db.collection('shared').doc('familyGroups').set({ groups: familyGroups });
        }
        buildMemberLookup();
    } catch (e) {
        console.error('載入家庭成員失敗:', e);
        familyGroups = defaultFamilyGroups;
        buildMemberLookup();
    }
}

async function saveFamilyGroups() {
    try {
        await db.collection('shared').doc('familyGroups').set({ groups: familyGroups });
        buildMemberLookup();
        console.log('家庭成員儲存成功');
    } catch (e) {
        console.error('儲存家庭成員失敗:', e);
        alert('儲存失敗: ' + e.message);
    }
}

// 產生新的成員 ID
function generateMemberId() {
    let maxNum = 0;
    familyGroups.forEach(g => {
        g.members.forEach(m => {
            const match = m.id.match(/^m(\d+)$/);
            if (match) {
                maxNum = Math.max(maxNum, parseInt(match[1]));
            }
        });
    });
    return 'm' + String(maxNum + 1).padStart(2, '0');
}

// 產生新的家庭 ID
function generateFamilyId() {
    let maxNum = 0;
    familyGroups.forEach(g => {
        const match = g.id.match(/^family(\d+)$/);
        if (match) {
            maxNum = Math.max(maxNum, parseInt(match[1]));
        }
    });
    return 'family' + (maxNum + 1);
}

// 把文字安全地放進 HTML（餐點或名字含有 " < & 等符號時不會弄壞畫面）
function esc(v) {
    return String(v == null ? '' : v)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
// 價格顯示：0 要顯示成 0（附餐），沒填才是空白
function priceVal(p) { return (p === 0 || p) ? p : ''; }

// ===== 全域變數 =====
let currentGatheringId = null;
let currentGatheringData = null;
let currentMenus = [];  // 改成陣列，支援多菜單
let unsubscribe = null;
let expandedGroups = new Set();
let isSuperAdmin = false;
let forcedWheelResult = null;
let wheelOptions = [];
let deleteTargetId = null;
let deleteType = 'gathering';
let menus = [];
let currentEditMenuId = null;
let editMenuItems = [];
let editMenuItemsOriginal = [];   // 開啟編輯器時的快照，用來比對哪些品項的價格/名稱被改了
let editingMenuItemIndex = null;  // 目前正在被行內編輯的品項索引
let activeSuggestionInput = null;

// 輪盤配色：從色票裡挑出跟整體木質／墨綠風格搭配、
// 深淺足夠讓白色文字看得清楚的顏色，冷暖交錯排列
const wheelColors = [
    '#92513b', // Redwood Deck 磚紅
    '#6c7878', // Weathered Blue 風化藍灰
    '#6e6848', // Wynmoor 橄欖
    '#724e38', // Sierra Brick 深棕
    '#556f56', // Green Shutter 墨綠
    '#88593d', // Chicago Brick 紅磚棕
    '#697f7d', // Teal Haze 青灰
    '#825f3f', // Rustic Brown 棕
    '#666b4b', // Pine Needle 松針綠
    '#65493d', // Root Brown 深褐
    '#525858', // Concord Blue 藍灰
    '#3c493f'  // Forest Floor 森林綠
];

// ===== DOM =====
const screens = {
    home: document.getElementById('home-screen'),
    gathering: document.getElementById('gathering-screen'),
    admin: document.getElementById('admin-screen'),
    superAdmin: document.getElementById('super-admin-screen'),
    menu: document.getElementById('menu-screen'),
    menuEdit: document.getElementById('menu-edit-screen')
};
const modals = {
    create: document.getElementById('create-modal'),
    delete: document.getElementById('delete-modal'),
    admin: document.getElementById('admin-modal'),
    superAdmin: document.getElementById('super-admin-modal'),
    summary: document.getElementById('summary-modal'),
    family: document.getElementById('family-modal'),
    menuView: document.getElementById('menu-view-modal'),
    menuPicker: document.getElementById('menu-picker-modal'),
    wheelMenu: document.getElementById('wheel-menu-modal'),
    menuImport: document.getElementById('menu-import-modal')
};

function showScreen(name) {
    Object.values(screens).forEach(s => s && s.classList.remove('active'));
    screens[name] && screens[name].classList.add('active');
}
function showModal(name) { modals[name].classList.add('active'); }
function hideModal(name) { modals[name].classList.remove('active'); }

// ===== 初始化 =====
document.addEventListener('DOMContentLoaded', async () => {
    await loadFamilyGroups();  // 先載入家庭成員
    loadGatherings();
    loadMenus();
    watchMenus();
    initWheel();
    setupEventListeners();
});

function setupEventListeners() {
    document.getElementById('create-gathering-btn').addEventListener('click', () => {
        document.getElementById('gathering-date').valueAsDate = new Date();
        updateFamilySelect();
        updateMenuSelect();
        showModal('create');
    });
    document.getElementById('cancel-create').addEventListener('click', () => hideModal('create'));
    document.getElementById('create-form').addEventListener('submit', createGathering);
    
    document.getElementById('cancel-delete').addEventListener('click', () => hideModal('delete'));
    document.getElementById('confirm-delete').addEventListener('click', confirmDelete);
    
    document.getElementById('admin-btn').addEventListener('click', () => showModal('admin'));
    document.getElementById('cancel-admin').addEventListener('click', () => hideModal('admin'));
    document.getElementById('admin-form').addEventListener('submit', adminLogin);
    document.getElementById('admin-back-to-home').addEventListener('click', () => showScreen('home'));
    
    document.getElementById('cancel-super-admin').addEventListener('click', () => hideModal('superAdmin'));
    document.getElementById('super-admin-form').addEventListener('submit', superAdminLogin);
    document.getElementById('super-admin-back').addEventListener('click', () => { isSuperAdmin = false; showScreen('home'); });
    document.getElementById('set-forced-result').addEventListener('click', setForcedResult);
    document.getElementById('clear-forced-result').addEventListener('click', clearForcedResult);
    
    document.getElementById('back-to-home').addEventListener('click', () => {
        if (unsubscribe) { unsubscribe(); unsubscribe = null; }
        expandedGroups.clear();
        showScreen('home');
        loadGatherings();
    });
    document.getElementById('close-order-btn').addEventListener('click', toggleOrderStatus);
    document.getElementById('summarize-btn').addEventListener('click', summarizeOrders);
    document.getElementById('close-summary').addEventListener('click', () => hideModal('summary'));
    document.getElementById('copy-summary').addEventListener('click', copySummary);
    document.getElementById('view-menu-btn').addEventListener('click', showMenuView);
    document.getElementById('close-menu-view').addEventListener('click', () => hideModal('menuView'));
    
    document.getElementById('close-menu-picker').addEventListener('click', () => hideModal('menuPicker'));
    const pickerSearch = document.getElementById('menu-picker-search');
    if (pickerSearch) pickerSearch.addEventListener('input', () => renderMenuPickerList(pickerSearch.value));
    const pickerContent = document.getElementById('menu-picker-content');
    if (pickerContent) {
        pickerContent.addEventListener('click', (e) => {
            const item = e.target.closest('.menu-picker-item');
            if (!item) return;
            const name = item.dataset.name || '';
            const price = parseInt(item.dataset.price) || 0;
            selectMenuPickerItem(name, price);
        });
    }
    
    document.getElementById('add-wheel-option').addEventListener('click', addWheelOption);
    document.getElementById('wheel-new-option').addEventListener('keypress', (e) => { if (e.key === 'Enter') { e.preventDefault(); addWheelOption(); } });
    document.getElementById('spin-wheel-btn').addEventListener('click', spinWheel);
    
    document.getElementById('wheel-load-menu-btn').addEventListener('click', openWheelMenuLoader);
    document.getElementById('cancel-wheel-menu').addEventListener('click', () => hideModal('wheelMenu'));
    document.getElementById('confirm-wheel-menu').addEventListener('click', confirmLoadWheelMenu);
    document.getElementById('wheel-clear-btn').addEventListener('click', clearWheelOptions);
    
    document.getElementById('menu-manage-btn').addEventListener('click', () => { showScreen('menu'); renderMenuList(); });
    document.getElementById('menu-back').addEventListener('click', () => showScreen('home'));
    document.getElementById('create-menu-btn').addEventListener('click', () => openMenuEditor(null));
    document.getElementById('menu-edit-back').addEventListener('click', () => { showScreen('menu'); renderMenuList(); });
    document.getElementById('add-menu-item').addEventListener('click', addMenuItem);
    document.getElementById('new-item-name').addEventListener('keypress', (e) => { if (e.key === 'Enter') { e.preventDefault(); addMenuItem(); } });
    document.getElementById('save-menu-btn').addEventListener('click', saveMenu);
    document.getElementById('bulk-adjust-btn').addEventListener('click', bulkAdjustMenuPrices);
    document.getElementById('menu-import-btn').addEventListener('click', openMenuImport);
    document.getElementById('menu-export-btn').addEventListener('click', exportMenuCsv);
    document.getElementById('cancel-menu-import').addEventListener('click', () => hideModal('menuImport'));
    document.getElementById('confirm-menu-import').addEventListener('click', applyMenuImport);
    document.getElementById('menu-import-file').addEventListener('change', handleMenuImportFile);
    document.getElementById('menu-import-text').addEventListener('input', e => setImportRows(parseMenuRows(textToRows(e.target.value))));
    document.querySelectorAll('input[name="import-mode"]').forEach(r => r.addEventListener('change', () => renderImportPreview()));
    
    Object.values(modals).forEach(modal => {
        if (modal) modal.addEventListener('click', (e) => { if (e.target === modal) modal.classList.remove('active'); });
    });
    
    // 家庭成員管理
    document.getElementById('add-family-btn').addEventListener('click', () => openFamilyEditor(null));
    document.getElementById('cancel-family').addEventListener('click', () => hideModal('family'));
    document.getElementById('save-family').addEventListener('click', saveFamily);
    document.getElementById('add-member-btn').addEventListener('click', addEditMember);
    document.getElementById('new-member-name').addEventListener('keypress', (e) => { 
        if (e.key === 'Enter') { e.preventDefault(); addEditMember(); } 
    });
    
    let clicks = 0, timer = null;
    document.querySelector('.app-title').addEventListener('click', () => {
        clicks++;
        clearTimeout(timer);
        timer = setTimeout(() => clicks = 0, 2000);
        if (clicks >= 5) { clicks = 0; showModal('superAdmin'); }
    });
    
    // 初始化菜單選單事件
    initMenuSuggestionEvents();
}

// ===== 聚餐列表 =====
async function loadGatherings() {
    const listEl = document.getElementById('gathering-list');
    try {
        const snapshot = await db.collection('gatherings').where('status', '==', 'active').orderBy('createdAt', 'desc').get();
        if (snapshot.empty) {
            listEl.innerHTML = '<p class="empty-message">目前沒有進行中的聚餐<br><span>點擊下方按鈕建立一個吧</span></p>';
            return;
        }
        // 點餐中的聚餐永遠排在已結束的聚餐上面；同一組內維持原本建立時間新到舊的排序
        // （Array.sort 是穩定排序，所以群組內的相對順序不會被打亂）
        const docs = snapshot.docs.slice().sort((a, b) => {
            const aClosed = a.data().orderStatus === 'closed' ? 1 : 0;
            const bClosed = b.data().orderStatus === 'closed' ? 1 : 0;
            return aClosed - bClosed;
        });
        listEl.innerHTML = '';
        docs.forEach(doc => listEl.appendChild(createGatheringCard(doc.id, doc.data(), false)));
    } catch (error) {
        console.error('載入失敗:', error);
        listEl.innerHTML = '<p class="empty-message">載入失敗，請重新整理</p>';
    }
}

function createGatheringCard(id, data, isAdmin) {
    const card = document.createElement('div');
    card.className = 'gathering-card';
    const attending = countAttending(data.attendees || {});
    const { count: orderCount, total: totalPrice } = countOrdersAndPrice(data.orders || {});
    const isClosed = data.orderStatus === 'closed';
    
    let actionsHtml = '';
    if (isAdmin) {
        actionsHtml = `
            <div class="gathering-card-actions">
                <button class="btn btn-small btn-ghost" onclick="event.stopPropagation(); toggleGatheringStatus('${id}', '${data.status}')">${data.status === 'active' ? '封存' : '恢復'}</button>
                <button class="btn btn-small btn-danger" onclick="event.stopPropagation(); requestDelete('${id}', 'gathering')">刪除</button>
            </div>`;
    }
    
    card.innerHTML = `
        <div class="gathering-card-header">
            <div class="gathering-card-title">${esc(data.name)}</div>
            ${isClosed ? '<span class="status-badge closed">已結單</span>' : ''}
        </div>
        <div class="gathering-card-info">${esc(data.date)}${data.restaurant ? ' · ' + esc(data.restaurant) : ''}</div>
        <div class="gathering-card-stats">
            <span>${attending} 人參加</span>
            <span>${orderCount} 份餐點</span>
            ${totalPrice > 0 ? `<span>$${totalPrice}</span>` : ''}
        </div>
        ${actionsHtml}
    `;
    card.addEventListener('click', () => openGathering(id));
    return card;
}

function requestDelete(id, type) {
    deleteTargetId = id;
    deleteType = type;
    showModal('delete');
}

async function confirmDelete() {
    if (!deleteTargetId) return;
    try {
        if (deleteType === 'gathering') {
            await db.collection('gatherings').doc(deleteTargetId).delete();
        } else if (deleteType === 'menu') {
            await db.collection('menus').doc(deleteTargetId).delete();
            await loadMenus();
            renderMenuList();
        }
        hideModal('delete');
        deleteTargetId = null;
        loadGatherings();
        if (screens.admin && screens.admin.classList.contains('active')) loadAdminGatherings();
        if (screens.superAdmin && screens.superAdmin.classList.contains('active')) loadSuperAdminGatherings();
    } catch (e) { console.error('刪除失敗:', e); alert('刪除失敗'); }
}

async function createGathering(e) {
    e.preventDefault();
    const name = document.getElementById('gathering-name').value.trim();
    const date = document.getElementById('gathering-date').value;
    const restaurant = document.getElementById('gathering-restaurant').value.trim();
    const menuIds = getSelectedMenuIds();  // 改成取得多個菜單 ID
    const familyGroupIds = getSelectedFamilyGroupIds();  // 這次聚餐要參加的家庭群組
    
    if (!name || !date) return alert('請填寫聚餐名稱和日期');
    if (familyGroupIds.length === 0) return alert('請至少勾選一個家庭群組');
    
    try {
        await db.collection('gatherings').add({
            name, date, restaurant, menuIds,  // 改成 menuIds 陣列
            familyGroupIds,  // 這場聚餐開放給哪些家庭群組參加
            status: 'active', orderStatus: 'open',
            attendees: {}, orders: {},
            createdAt: firebase.firestore.FieldValue.serverTimestamp()
        });
        hideModal('create');
        document.getElementById('create-form').reset();
        // 清除 checkbox 勾選，並把家庭群組勾選恢復成預設全選狀態
        document.querySelectorAll('#gathering-menu-checkboxes input[type="checkbox"]').forEach(cb => cb.checked = false);
        updateFamilySelect();
        loadGatherings();
    } catch (e) { console.error('建立失敗:', e); alert('建立失敗'); }
}

// ===== 聚餐詳情 =====
function openGathering(id) {
    if (unsubscribe) { unsubscribe(); unsubscribe = null; }
    currentGatheringId = id;
    showScreen('gathering');
    unsubscribe = db.collection('gatherings').doc(id).onSnapshot(doc => {
        if (!doc.exists) { alert('聚餐不存在'); showScreen('home'); return; }
        currentGatheringData = doc.data();
        
        // 載入多菜單（相容舊的單一 menuId）
        const menuIds = currentGatheringData.menuIds || (currentGatheringData.menuId ? [currentGatheringData.menuId] : []);
        currentMenus = menuIds.map(id => menus.find(m => m.id === id)).filter(m => m);
        
        renderGatheringDetail(currentGatheringData);
    });
}

function renderGatheringDetail(data) {
    // 如果正在處理選單選擇，跳過這次渲染
    if (skipNextRender) {
        console.log('跳過渲染，等待資料庫更新');
        return;
    }
    
    document.getElementById('gathering-title').textContent = data.name;
    document.getElementById('gathering-info').textContent = `${data.date}${data.restaurant ? ' · ' + data.restaurant : ''}`;
    
    const menuRow = document.getElementById('gathering-menu-row');
    const menuInfo = document.getElementById('gathering-menu-info');
    if (currentMenus.length > 0) {
        menuInfo.textContent = `使用菜單：${currentMenus.map(m => m.name).join('、')}`;
        menuRow.style.display = 'flex';
    } else {
        menuRow.style.display = 'none';
    }
    
    const statusEl = document.getElementById('gathering-status');
    const isClosed = data.orderStatus === 'closed';
    statusEl.textContent = isClosed ? '已結單' : '點餐中';
    statusEl.className = 'status-badge ' + (isClosed ? 'closed' : 'ordering');
    
    document.getElementById('close-order-btn').textContent = isClosed ? '重新開放' : '結束點餐';
    
    const { count: orderCount, total: totalPrice } = countOrdersAndPrice(data.orders || {});
    document.getElementById('total-attending').textContent = countAttending(data.attendees || {});
    document.getElementById('total-ordered').textContent = orderCount;
    document.getElementById('total-price').textContent = '$' + totalPrice;
    
    // 重畫前記住「正在輸入的那一格」，重畫後放回去：
    // 其他家人同時在點餐時，畫面會即時更新，但不會把你打到一半的字洗掉、也不會收起鍵盤
    const active = document.activeElement;
    let keep = null;
    if (active && (active.classList.contains('order-input') || active.classList.contains('order-price'))) {
        keep = {
            cls: active.classList.contains('order-input') ? 'order-input' : 'order-price',
            memberId: active.dataset.memberId, index: active.dataset.index,
            value: active.value, start: null, end: null
        };
        try { keep.start = active.selectionStart; keep.end = active.selectionEnd; } catch (e) {}
    }
    
    renderFamilyGroups(data.attendees || {}, data.orders || {}, isClosed);
    
    if (keep) {
        const el = document.querySelector(`input.${keep.cls}[data-member-id="${keep.memberId}"][data-index="${keep.index}"]`);
        if (el && !el.disabled) {
            el.value = keep.value;
            el.focus({ preventScroll: true });
            try { if (keep.start !== null) el.setSelectionRange(keep.start, keep.end); } catch (e) {}
            if (keep.cls === 'order-input') activeSuggestionInput = el;
        }
    }
}

function renderFamilyGroups(attendees, orders, isClosed) {
    const container = document.getElementById('family-groups');
    container.innerHTML = '';
    const canEdit = !isClosed || isSuperAdmin;
    
    // 只顯示這場聚餐當初勾選要參加的家庭群組；
    // 舊資料沒有這個欄位的話，維持原本「顯示所有家庭」的行為，避免既有聚餐被影響
    const selectedIds = currentGatheringData && currentGatheringData.familyGroupIds;
    const groupsToShow = Array.isArray(selectedIds)
        ? familyGroups.filter(g => selectedIds.includes(g.id))
        : familyGroups;
    
    groupsToShow.forEach(group => {
        const el = document.createElement('div');
        el.className = 'family-group' + (expandedGroups.has(group.id) ? ' expanded' : '');
        el.id = `group-${group.id}`;
        
        const count = group.members.filter(m => attendees[m.id]).length;
        let groupTotal = 0;
        group.members.forEach(m => {
            const memberOrders = orders[m.id] || [];
            memberOrders.forEach(o => { if (o && o.price) groupTotal += parseInt(o.price) || 0; });
        });
        
        el.innerHTML = `
            <div class="group-header" onclick="toggleGroup('${group.id}')">
                <div>
                    <span class="group-title">${esc(group.name)}</span>
                    <span class="group-count">（${count}/${group.members.length}）</span>
                </div>
                <span class="group-toggle">▼</span>
            </div>
            <div class="group-content">
                ${group.members.map(m => renderMember(m, attendees, orders, canEdit)).join('')}
                ${groupTotal > 0 ? `<div class="group-total">小計：$${groupTotal}</div>` : ''}
            </div>
        `;
        container.appendChild(el);
    });
}

function renderMember(member, attendees, orders, canEdit) {
    const memberId = member.id;
    const memberName = member.name;
    const attending = attendees[memberId] || false;
    const memberOrders = orders[memberId] || [];
    const display = memberOrders.length > 0 ? memberOrders : [{ name: '', price: '' }];
    
    let memberTotal = 0;
    memberOrders.forEach(o => { if (o && o.price) memberTotal += parseInt(o.price) || 0; });
    
    return `
        <div class="member-item" data-member-id="${memberId}">
            <div class="member-row">
                <input type="checkbox" class="member-checkbox" ${attending ? 'checked' : ''} ${canEdit ? '' : 'disabled'}
                    onchange="updateAttendance('${memberId}', this.checked)">
                <span class="member-name">${esc(memberName)}</span>
                <span class="member-status ${attending ? '' : 'not-attending'}">${attending ? '參加' : '未參加'}</span>
                ${memberTotal > 0 ? `<span class="member-total">$${memberTotal}</span>` : ''}
            </div>
            <div class="orders-container">
                ${display.map((o, i) => `
                    <div class="order-item">
                        <div class="order-input-wrapper">
                            <input type="text" class="order-input" placeholder="輸入餐點..." 
                                value="${esc(o.name)}"
                                ${attending && canEdit ? '' : 'disabled'} 
                                data-member-id="${memberId}" data-index="${i}"
                                oninput="showMenuSuggestions(this)"
                                onblur="handleInputBlur(this, '${memberId}', ${i})"
                                onfocus="showMenuSuggestions(this)">
                        </div>
                        <input type="number" class="order-price" placeholder="$" 
                            value="${priceVal(o.price)}" inputmode="numeric" pattern="[0-9]*"
                            ${attending && canEdit ? '' : 'disabled'}
                            data-member-id="${memberId}" data-index="${i}"
                            onblur="handlePriceBlur(this, '${memberId}', ${i})">
                        ${currentMenus.length > 0 ? `<button type="button" class="btn-pick-menu" onclick="openMenuPicker('${memberId}', ${i})" ${attending && canEdit ? '' : 'disabled'} title="從菜單選擇">🍽</button>` : ''}
                        ${display.length > 1 ? `<button class="btn-remove-order" onclick="removeOrder('${memberId}', ${i})" ${canEdit ? '' : 'disabled'}>×</button>` : ''}
                    </div>
                `).join('')}
                <button class="btn-add-order" onclick="addOrder('${memberId}')" ${attending && canEdit ? '' : 'disabled'}>+ 新增餐點</button>
            </div>
        </div>
    `;
}

function toggleGroup(id) {
    const el = document.getElementById(`group-${id}`);
    el.classList.toggle('expanded');
    expandedGroups.has(id) ? expandedGroups.delete(id) : expandedGroups.add(id);
}

// ===== 菜單提示 =====
let suggestionJustSelected = false;
let skipNextRender = false;  // 防止選擇後被 Firestore 更新覆蓋

function showMenuSuggestions(input) {
    const suggestions = document.getElementById('menu-suggestions');
    const value = input.value.trim().toLowerCase();
    
    // 每次都更新，確保指向正確的輸入框
    activeSuggestionInput = input;
    
    // 合併所有菜單的項目
    if (currentMenus.length === 0) {
        suggestions.classList.remove('show');
        return;
    }
    
    const allItems = currentMenus.flatMap(menu => menu.items || []);
    if (allItems.length === 0) {
        suggestions.classList.remove('show');
        return;
    }
    
    // 空值時顯示所有選項，有輸入時過濾
    const matches = value.length === 0 
        ? allItems 
        : allItems.filter(item => item.name.toLowerCase().includes(value));
    
    if (matches.length === 0) {
        suggestions.classList.remove('show');
        return;
    }
    
    // 把目標輸入框的資訊存到選單的 data 屬性上
    suggestions.dataset.targetMemberId = input.dataset.memberId;
    suggestions.dataset.targetIndex = input.dataset.index;
    
    // 計算位置
    const rect = input.getBoundingClientRect();
    const viewportHeight = window.innerHeight;
    const spaceBelow = viewportHeight - rect.bottom;
    const menuHeight = Math.min(matches.length * 72, 260);
    
    if (spaceBelow < menuHeight && rect.top > menuHeight) {
        suggestions.style.bottom = (viewportHeight - rect.top + 4) + 'px';
        suggestions.style.top = 'auto';
    } else {
        suggestions.style.top = (rect.bottom + 4) + 'px';
        suggestions.style.bottom = 'auto';
    }
    
    suggestions.style.left = rect.left + 'px';
    suggestions.style.width = Math.max(rect.width, 280) + 'px';
    
    // 使用 data 屬性存儲資料
    suggestions.innerHTML = matches.map(item => `
        <div class="menu-suggestion-item" data-name="${esc(item.name)}" data-price="${item.price || 0}">
            <span class="menu-suggestion-name">${esc(item.name)}</span>
            ${item.price ? `<span class="menu-suggestion-price">$${item.price}</span>` : ''}
        </div>
    `).join('');
    
    suggestions.classList.add('show');
}

function selectSuggestion(name, price) {
    const suggestions = document.getElementById('menu-suggestions');
    
    // 從選單的 data 屬性獲取目標資訊
    const memberId = suggestions.dataset.targetMemberId;
    const index = suggestions.dataset.targetIndex;
    
    console.log('selectSuggestion 被呼叫:', name, price);
    console.log('目標 memberId:', memberId, 'index:', index);
    
    if (!memberId || index === undefined) {
        console.error('找不到目標輸入框資訊');
        return;
    }
    
    suggestionJustSelected = true;
    skipNextRender = true;  // 防止 Firestore 更新覆蓋輸入框
    
    // 隱藏選單
    suggestions.classList.remove('show');
    
    // 用 querySelector 直接找到正確的輸入框
    const nameInput = document.querySelector(`input.order-input[data-member-id="${memberId}"][data-index="${index}"]`);
    const priceInputEl = document.querySelector(`input.order-price[data-member-id="${memberId}"][data-index="${index}"]`);
    
    console.log('找到的名稱輸入框:', nameInput);
    console.log('找到的價格輸入框:', priceInputEl);
    
    // 設定餐點名稱
    if (nameInput) {
        nameInput.value = name;
        console.log('已設定名稱:', name);
    }
    
    // 設定價格（包含 0 元的情況）
    if (priceInputEl && price !== undefined && price !== null) {
        priceInputEl.value = price;
        console.log('已設定價格:', price);
    }
    
    // 更新資料庫
    const fields = { name };
    if (price !== undefined && price !== null) fields.price = price;
    updateOrderFields(memberId, parseInt(index), fields);
    
    activeSuggestionInput = null;
    
    // 延遲後重置標記，讓 Firestore 更新後可以正常渲染
    setTimeout(() => {
        suggestionJustSelected = false;
        skipNextRender = false;
        if (currentGatheringData) renderGatheringDetail(currentGatheringData);
    }, 800);
}

// 讀出資料庫裡目前這一筆餐點的內容，用來判斷「值有沒有真的改變」
function savedOrder(memberId, index) {
    const arr = (currentGatheringData && currentGatheringData.orders && currentGatheringData.orders[memberId]) || [];
    return arr[index] || { name: '', price: '' };
}

function handleInputBlur(input, memberId, index) {
    // 如果剛選擇了選單項目，不處理 blur
    if (suggestionJustSelected) return;
    
    setTimeout(() => {
        if (suggestionJustSelected) return;
        // 沒有改變就不寫入：避免每次點來點去都觸發整個畫面重畫，把正在輸入的下一格洗掉
        if ((savedOrder(memberId, index).name || '') === input.value.trim()) return;
        updateSingleOrder(memberId, index, 'name', input.value);
    }, 100);
}

function handlePriceBlur(input, memberId, index) {
    if (String(priceVal(savedOrder(memberId, index).price)) === input.value.trim()) return;
    updateSingleOrder(memberId, index, 'price', input.value);
}

// 初始化選單事件監聽
let suggestionPointerStart = null;  // 記錄按下選單項目當下的座標，用來判斷是「點選」還是「滑動捲軸」

function initMenuSuggestionEvents() {
    // 點擊選單外部時關閉（但排除選單本身和輸入框）
    document.addEventListener('pointerdown', (e) => {
        const menu = document.getElementById('menu-suggestions');
        if (!menu || !menu.classList.contains('show')) return;
        
        const hitMenu = menu.contains(e.target);
        const hitInput = activeSuggestionInput && (e.target === activeSuggestionInput);
        
        if (!hitMenu && !hitInput) {
            menu.classList.remove('show');
        }
    }, { capture: true });
    
    // 選單項目：先在 pointerdown 記錄起始位置，等 pointerup 時手指幾乎沒移動才算「點選」，
    // 避免使用者想在選單裡滑動捲軸時，手指一碰到項目就被誤觸選走
    document.addEventListener('pointerdown', (e) => {
        const item = e.target.closest('.menu-suggestion-item');
        if (!item) { suggestionPointerStart = null; return; }
        suggestionPointerStart = { x: e.clientX, y: e.clientY, item };
    }, { capture: true });
    
    document.addEventListener('pointerup', (e) => {
        if (!suggestionPointerStart) return;
        const { x, y, item } = suggestionPointerStart;
        suggestionPointerStart = null;
        
        const movedX = Math.abs(e.clientX - x);
        const movedY = Math.abs(e.clientY - y);
        if (movedX > 10 || movedY > 10) return;  // 移動超過門檻，視為捲動手勢，不當作點選
        
        // 手指放開時要還在同一個項目上才算數（避免按下後滑到別的項目上放開）
        if (e.target.closest('.menu-suggestion-item') !== item) return;
        
        e.preventDefault();  // 阻止 blur 事件
        e.stopPropagation();
        
        const name = item.dataset.name || '';
        const price = parseInt(item.dataset.price) || 0;
        selectSuggestion(name, price);
    }, { capture: true });
    
    // 手指離開螢幕範圍或手勢被中斷時，重置狀態
    document.addEventListener('pointercancel', () => { suggestionPointerStart = null; }, { capture: true });
}

// ===== 資料操作 - 使用整個物件更新避免中文路徑問題 =====
// 所有「點餐／出席」寫入都走 transaction：讀取最新資料 → 修改 → 寫回，
// 同時有多個寫入（例如選餐點時同時寫名稱＋價格、或多人同時操作）也不會互相蓋掉
async function mutateGathering(mutator) {
    if (!currentGatheringId) return;
    const ref = db.collection('gatherings').doc(currentGatheringId);
    try {
        await db.runTransaction(async tx => {
            const snap = await tx.get(ref);
            const data = snap.data() || {};
            // 有人已經按了「結束點餐」，但你的畫面還沒更新 → 不再寫入，避免結單後還被偷偷改掉
            if (data.orderStatus === 'closed' && !isSuperAdmin) throw new Error('ORDER_CLOSED');
            const orders = data.orders || {};
            const attendees = data.attendees || {};
            mutator(orders, attendees);
            tx.update(ref, { orders, attendees });
        });
    } catch (e) {
        if (e && e.message === 'ORDER_CLOSED') { alert('這場聚餐已經結單，無法再修改'); return; }
        console.error('更新資料失敗:', e);
        alert('儲存失敗，請檢查網路後再試一次');
    }
}

async function updateAttendance(memberId, attending) {
    if (!attending) {
        const arr = (currentGatheringData && currentGatheringData.orders && currentGatheringData.orders[memberId]) || [];
        const has = arr.some(o => o && o.name && String(o.name).trim());
        if (has && !confirm(`取消「${memberNameById[memberId] || ''}」的參加，會一併清除已點的餐點，確定嗎？`)) {
            renderGatheringDetail(currentGatheringData);  // 把勾勾還原
            return;
        }
    }
    await mutateGathering((orders, attendees) => {
        attendees[memberId] = attending;
        if (!attending) {
            delete orders[memberId];
        } else {
            orders[memberId] = [{ name: '', price: '' }];
        }
    });
}

// 一次更新同一筆餐點的名稱和／或價格（fields 例如 { name, price }）
async function updateOrderFields(memberId, index, fields) {
    await mutateGathering(orders => {
        const arr = Array.isArray(orders[memberId]) ? orders[memberId] : [];
        while (arr.length <= index) arr.push({ name: '', price: '' });
        const cur = arr[index] || { name: '', price: '' };
        if ('name' in fields) cur.name = String(fields.name == null ? '' : fields.name).trim();
        if ('price' in fields) {
            const n = parseInt(fields.price);
            cur.price = (fields.price === '' || fields.price == null || isNaN(n)) ? '' : n;  // 允許 0
        }
        arr[index] = cur;
        orders[memberId] = arr;
    });
}

async function updateSingleOrder(memberId, index, field, value) {
    return updateOrderFields(memberId, index, { [field]: value });
}

async function addOrder(memberId) {
    await mutateGathering(orders => {
        const arr = orders[memberId] || [];
        arr.push({ name: '', price: '' });
        orders[memberId] = arr;
    });
}

async function removeOrder(memberId, index) {
    await mutateGathering(orders => {
        const arr = orders[memberId] || [];
        arr.splice(index, 1);
        if (arr.length === 0) arr.push({ name: '', price: '' });
        orders[memberId] = arr;
    });
}

async function toggleOrderStatus() {
    if (!currentGatheringId || !currentGatheringData) return;
    const newStatus = currentGatheringData.orderStatus === 'closed' ? 'open' : 'closed';
    await db.collection('gatherings').doc(currentGatheringId).update({ orderStatus: newStatus });
}

function countAttending(a) { return Object.values(a).filter(v => v).length; }

function countOrdersAndPrice(orders) {
    let count = 0, total = 0;
    Object.values(orders).forEach(arr => {
        if (Array.isArray(arr)) {
            arr.forEach(o => {
                if (o && o.name && o.name.trim()) {
                    count++;
                    if (o.price) total += parseInt(o.price) || 0;
                }
            });
        }
    });
    return { count, total };
}

// ===== 統計 =====
let summaryGroupedRaw = [];       // 未排序的餐點統計原始資料
let summaryMemberDetails = [];
let summaryFamilyTotals = {};
let summarySortDir = 'desc';      // 'desc' = 貴的排最上面（預設）,'asc' = 便宜的排最上面

async function summarizeOrders() {
    const data = currentGatheringData;
    if (!data) return;
    const orders = data.orders || {};
    const attendees = data.attendees || {};
    
    const allItems = [];
    const memberDetails = [];
    const familyTotals = {};
    
    // 統計時也只看這場聚餐當初勾選參加的家庭群組（舊資料沒有這欄位就維持看全部）
    const selectedIds = data.familyGroupIds;
    const groupsToCount = Array.isArray(selectedIds)
        ? familyGroups.filter(g => selectedIds.includes(g.id))
        : familyGroups;
    
    groupsToCount.forEach(g => {
        familyTotals[g.name] = 0;
        g.members.forEach(member => {
            const memberId = member.id;
            const memberName = member.name;
            if (!attendees[memberId]) return;
            const arr = orders[memberId] || [];
            const validOrders = arr.filter(o => o && o.name && o.name.trim());
            let memberTotal = 0;
            
            validOrders.forEach(o => {
                allItems.push({ name: o.name.trim(), price: o.price || 0 });
                if (o.price) memberTotal += parseInt(o.price) || 0;
            });
            
            if (validOrders.length > 0) {
                memberDetails.push({ member: memberName, orders: validOrders, total: memberTotal, family: g.name });
                familyTotals[g.name] += memberTotal;
            }
        });
    });
    
    summaryGroupedRaw = simpleSummarize(allItems);
    summaryMemberDetails = memberDetails;
    summaryFamilyTotals = familyTotals;
    summarySortDir = 'desc';
    renderSummary();
    showModal('summary');
}

function simpleSummarize(items) {
    const map = {};
    items.forEach(item => {
        const key = item.name;
        if (!map[key]) map[key] = { count: 0, totalPrice: 0 };
        map[key].count++;
        map[key].totalPrice += parseInt(item.price) || 0;
    });
    return Object.entries(map).map(([name, data]) => ({ name, count: data.count, totalPrice: data.totalPrice }));
}

// 切換「餐點統計」的金額排序方向
function toggleSummarySort(dir) {
    if (summarySortDir === dir) return;
    summarySortDir = dir;
    renderSummary();
}

function renderSummary() {
    const container = document.getElementById('summary-content');
    const grandTotal = Object.values(summaryFamilyTotals).reduce((a, b) => a + b, 0);
    
    if (summaryGroupedRaw.length === 0) {
        container.innerHTML = '<p style="text-align:center;color:#9a9285;padding:20px;">尚無餐點資料</p>';
        return;
    }
    
    // 依照目前選擇的方向排序（貴到便宜 / 便宜到貴），金額相同時維持原本順序
    const sorted = summaryGroupedRaw.slice().sort((a, b) =>
        summarySortDir === 'desc' ? b.totalPrice - a.totalPrice : a.totalPrice - b.totalPrice
    );
    
    let html = `
        <div class="summary-section">
            <div class="summary-section-header">
                <h3>餐點統計</h3>
                <div class="summary-sort-toggle">
                    <button class="summary-sort-btn ${summarySortDir === 'desc' ? 'active' : ''}" onclick="toggleSummarySort('desc')" title="貴到便宜" aria-label="貴到便宜"><svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><rect x="3" y="4" width="14" height="2.4" rx="1.2"/><rect x="3" y="8.8" width="10" height="2.4" rx="1.2"/><rect x="3" y="13.6" width="6" height="2.4" rx="1.2"/></svg></button>
                    <button class="summary-sort-btn ${summarySortDir === 'asc' ? 'active' : ''}" onclick="toggleSummarySort('asc')" title="便宜到貴" aria-label="便宜到貴"><svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><rect x="3" y="4" width="6" height="2.4" rx="1.2"/><rect x="3" y="8.8" width="10" height="2.4" rx="1.2"/><rect x="3" y="13.6" width="14" height="2.4" rx="1.2"/></svg></button>
                </div>
            </div>`;
    sorted.forEach(i => {
        html += `<div class="summary-item">
            <span class="summary-item-name">${i.name}</span>
            <div>
                <span class="summary-item-count">x ${i.count}</span>
                ${i.totalPrice > 0 ? `<span class="summary-item-price">$${i.totalPrice}</span>` : ''}
            </div>
        </div>`;
    });
    html += `<div class="summary-total">共 ${sorted.reduce((s, i) => s + i.count, 0)} 份${grandTotal > 0 ? `，總計 $${grandTotal}` : ''}</div></div>`;
    
    html += '<div class="summary-section"><h3>各家庭金額</h3>';
    Object.entries(summaryFamilyTotals).forEach(([name, total]) => {
        if (total > 0) {
            html += `<div class="summary-item"><span class="summary-item-name">${name}</span><span class="summary-item-price">$${total}</span></div>`;
        }
    });
    html += '</div>';
    
    html += '<div class="summary-section"><h3>個人明細</h3>';
    summaryMemberDetails.forEach(d => {
        const items = d.orders.map(o => o.name + (o.price ? `($${o.price})` : '')).join('、');
        html += `<div class="summary-item">
            <span class="summary-item-name">${d.member}</span>
            <span style="color:var(--text-secondary);font-size:var(--fs-sm);">${items}${d.total > 0 ? ` = $${d.total}` : ''}</span>
        </div>`;
    });
    html += '</div>';
    
    container.innerHTML = html;
}

function copySummary() {
    const data = currentGatheringData;
    if (!data) return;
    const orders = data.orders || {};
    const attendees = data.attendees || {};
    
    const items = [];
    let grandTotal = 0;
    
    const selectedIds = data.familyGroupIds;
    const groupsToCount = Array.isArray(selectedIds)
        ? familyGroups.filter(g => selectedIds.includes(g.id))
        : familyGroups;
    
    groupsToCount.forEach(g => {
        g.members.forEach(member => {
            if (attendees[member.id]) {
                const arr = orders[member.id] || [];
                arr.filter(o => o && o.name && o.name.trim()).forEach(o => {
                    items.push({ name: o.name.trim(), price: o.price || 0 });
                    grandTotal += parseInt(o.price) || 0;
                });
            }
        });
    });
    
    // 複製結果時，餐點順序跟畫面上目前選擇的排序方式（貴到便宜／便宜到貴）保持一致
    const grouped = simpleSummarize(items).sort((a, b) =>
        summarySortDir === 'desc' ? b.totalPrice - a.totalPrice : a.totalPrice - b.totalPrice
    );
    let text = `${data.name}\n${data.date}${data.restaurant ? ' · ' + data.restaurant : ''}\n\n餐點統計：\n`;
    grouped.forEach(i => text += `- ${i.name} x ${i.count}\n`);
    text += `\n共 ${grouped.reduce((s, i) => s + i.count, 0)} 份`;
    if (grandTotal > 0) text += `，總計 $${grandTotal}`;
    
    navigator.clipboard.writeText(text).then(() => alert('已複製')).catch(() => {
        const ta = document.createElement('textarea');
        ta.value = text; document.body.appendChild(ta);
        ta.select(); document.execCommand('copy');
        document.body.removeChild(ta); alert('已複製');
    });
}

function showMenuView() {
    if (currentMenus.length === 0) {
        alert('沒有菜單資料');
        return;
    }
    
    document.getElementById('menu-view-title').textContent = '菜單一覽';
    
    const content = document.getElementById('menu-view-content');
    
    // 分類顯示每個菜單
    content.innerHTML = currentMenus.map(menu => `
        <div class="menu-view-category">${menu.name}</div>
        ${(menu.items || []).map(item => `
            <div class="menu-view-item">
                <span class="menu-view-item-name">${item.name}</span>
                <span class="menu-view-item-price">${item.price ? '$' + item.price : '-'}</span>
            </div>
        `).join('')}
    `).join('');
    
    showModal('menuView');
}

// ===== 選餐點視窗（獨立彈出畫面，點擊每個人的餐點時可以打開）=====
let pickerTargetMemberId = null;
let pickerTargetIndex = null;

function openMenuPicker(memberId, index) {
    if (currentMenus.length === 0) return;  // 沒有載入菜單時不開啟
    
    pickerTargetMemberId = memberId;
    pickerTargetIndex = index;
    
    const searchInput = document.getElementById('menu-picker-search');
    if (searchInput) searchInput.value = '';
    
    renderMenuPickerList('');
    showModal('menuPicker');
    
    if (searchInput) setTimeout(() => searchInput.focus(), 100);
}

function renderMenuPickerList(filter) {
    const content = document.getElementById('menu-picker-content');
    const q = (filter || '').trim().toLowerCase();
    
    let html = '';
    currentMenus.forEach(menu => {
        const items = (menu.items || []).filter(item => !q || item.name.toLowerCase().includes(q));
        if (items.length === 0) return;
        html += `<div class="menu-view-category">${menu.name}</div>`;
        items.forEach(item => {
            html += `
                <div class="menu-picker-item" data-name="${esc(item.name)}" data-price="${item.price || 0}">
                    <span class="menu-picker-item-name">${esc(item.name)}</span>
                    <span class="menu-picker-item-price">${item.price ? '$' + item.price : '-'}</span>
                </div>
            `;
        });
    });
    
    content.innerHTML = html || '<p class="empty-message">找不到符合的餐點</p>';
}

function selectMenuPickerItem(name, price) {
    if (!pickerTargetMemberId || pickerTargetIndex === null) return;
    const memberId = pickerTargetMemberId;
    const index = pickerTargetIndex;
    
    skipNextRender = true;  // 防止 Firestore 更新覆蓋輸入框
    
    // 直接更新畫面上的輸入框，讓使用者立即看到結果
    const nameInput = document.querySelector(`input.order-input[data-member-id="${memberId}"][data-index="${index}"]`);
    const priceInputEl = document.querySelector(`input.order-price[data-member-id="${memberId}"][data-index="${index}"]`);
    if (nameInput) nameInput.value = name;
    if (priceInputEl) priceInputEl.value = price;
    
    updateOrderFields(memberId, index, { name, price });
    
    hideModal('menuPicker');
    pickerTargetMemberId = null;
    pickerTargetIndex = null;
    
    setTimeout(() => { skipNextRender = false; if (currentGatheringData) renderGatheringDetail(currentGatheringData); }, 800);
}

// ===== 輪盤（全域共用，使用獨立的 Firestore document）=====
let wheelUnsubscribe = null;

function initWheel() {
    // 監聽轉盤資料的即時變化
    wheelUnsubscribe = db.collection('shared').doc('wheel').onSnapshot(doc => {
        if (doc.exists) {
            const data = doc.data();
            wheelOptions = data.options || [];
            const lastResult = data.result || null;
            
            console.log('轉盤資料更新:', wheelOptions, '結果:', lastResult);
            
            renderWheelOptions();
            if (!wheelSpinning) {
                // 保留當前角度重繪
                drawWheel(wheelAngle);
            }
            
            // 顯示結果
            const resultEl = document.getElementById('wheel-result');
            if (lastResult) {
                resultEl.textContent = `結果：${lastResult}`;
                resultEl.classList.add('show');
            } else {
                resultEl.classList.remove('show');
            }
        } else {
            // 如果文件不存在，建立它
            db.collection('shared').doc('wheel').set({
                options: [],
                result: null
            });
        }
    }, err => {
        console.error('監聽轉盤失敗:', err);
    });
}

async function saveWheelOptions() {
    console.log('儲存轉盤選項:', wheelOptions);
    try {
        await db.collection('shared').doc('wheel').update({
            options: wheelOptions
        });
        console.log('轉盤選項儲存成功');
    } catch (e) {
        // 如果文件不存在，用 set 建立
        if (e.code === 'not-found') {
            await db.collection('shared').doc('wheel').set({
                options: wheelOptions,
                result: null
            });
            console.log('轉盤選項建立成功');
        } else {
            console.error('儲存轉盤選項失敗:', e);
            alert('儲存失敗: ' + e.message);
        }
    }
}

async function saveWheelResult(resultText) {
    console.log('儲存轉盤結果:', resultText);
    try {
        await db.collection('shared').doc('wheel').update({
            result: resultText
        });
        console.log('轉盤結果儲存成功');
    } catch (e) {
        console.error('儲存轉盤結果失敗:', e);
    }
}

function renderWheelOptions() {
    const list = document.getElementById('wheel-options-list');
    if (!list) return;
    list.innerHTML = wheelOptions.map((opt, i) => `
        <span class="wheel-option-tag">${opt}<button class="wheel-option-remove" onclick="removeWheelOption(${i})">×</button></span>
    `).join('');
}

async function addWheelOption() {
    const input = document.getElementById('wheel-new-option');
    const val = input.value.trim();
    console.log('addWheelOption 被呼叫, 值:', val);
    if (!val) return;
    
    wheelOptions.push(val);
    renderWheelOptions();
    drawWheel(wheelAngle);  // 保留當前角度
    input.value = '';
    
    await saveWheelOptions();
}

async function removeWheelOption(i) {
    console.log('removeWheelOption 被呼叫, index:', i);
    wheelOptions.splice(i, 1);
    renderWheelOptions();
    drawWheel(wheelAngle);  // 保留當前角度
    
    await saveWheelOptions();
}

// 從菜單直接把品項名稱載入成轉盤選項
function openWheelMenuLoader() {
    if (menus.length === 0) {
        alert('尚無菜單，請先到「菜單管理」建立菜單');
        return;
    }
    
    const container = document.getElementById('wheel-menu-checkboxes');
    container.innerHTML = menus.map(m => `
        <div class="menu-checkbox-item">
            <input type="checkbox" id="wheel-menu-cb-${m.id}" value="${m.id}" checked>
            <label for="wheel-menu-cb-${m.id}">${m.name}（${(m.items || []).length} 項）</label>
        </div>
    `).join('');
    
    showModal('wheelMenu');
}

async function confirmLoadWheelMenu() {
    const checkedIds = Array.from(
        document.querySelectorAll('#wheel-menu-checkboxes input[type="checkbox"]:checked')
    ).map(cb => cb.value);
    
    hideModal('wheelMenu');
    if (checkedIds.length === 0) return;
    
    // 用目前已經存在的選項去重，同一個名稱不會重複加入
    const existing = new Set(wheelOptions.map(o => o.trim()));
    let addedCount = 0;
    
    checkedIds.forEach(menuId => {
        const menu = menus.find(m => m.id === menuId);
        if (!menu) return;
        (menu.items || []).forEach(item => {
            const name = (item.name || '').trim();
            if (!name || existing.has(name)) return;
            existing.add(name);
            wheelOptions.push(name);
            addedCount++;
        });
    });
    
    if (addedCount === 0) {
        alert('選擇的菜單品項都已經在轉盤裡了');
        return;
    }
    
    renderWheelOptions();
    drawWheel(wheelAngle);  // 保留當前角度
    await saveWheelOptions();
}

// 一鍵清空轉盤所有選項（共用資料，所以先跟使用者確認）
async function clearWheelOptions() {
    if (wheelOptions.length === 0) return;
    if (!confirm('確定要清空轉盤裡所有選項嗎？此操作無法復原，所有人看到的轉盤都會一起被清空。')) return;
    
    wheelOptions = [];
    renderWheelOptions();
    drawWheel(wheelAngle);  // 保留當前角度
    await saveWheelOptions();
}

function drawWheel(rotation = 0) {
    const canvas = document.getElementById('wheel-canvas');
    const ctx = canvas.getContext('2d');
    const size = canvas.width;
    const center = size / 2;
    const radius = center - 5;
    
    ctx.clearRect(0, 0, size, size);
    
    if (wheelOptions.length === 0) {
        ctx.fillStyle = '#ede8df';
        ctx.beginPath();
        ctx.arc(center, center, radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#9a9285';
        ctx.font = '14px "Huninn", "Noto Sans TC", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('請新增選項', center, center);
        return;
    }
    
    const n = wheelOptions.length;
    const arc = (Math.PI * 2) / n;
    
    // 選項越多，扇形越窄，字體跟可顯示字數也要跟著縮小，
    // 避免文字寬度超過扇形本身，導致視覺上「超框」
    const fontSize = n <= 6 ? 13 : n <= 10 ? 12 : n <= 14 ? 11 : 10;
    const maxChars = n <= 6 ? 8 : n <= 10 ? 6 : n <= 14 ? 5 : 4;
    
    ctx.save();
    ctx.translate(center, center);
    ctx.rotate(rotation);
    
    for (let i = 0; i < n; i++) {
        const angle = i * arc - Math.PI / 2;
        
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.arc(0, 0, radius, angle, angle + arc);
        ctx.closePath();
        ctx.fillStyle = wheelColors[i % wheelColors.length];
        ctx.fill();
        ctx.strokeStyle = '#fdfcfa';
        ctx.lineWidth = 2;
        ctx.stroke();
        
        // 用扇形本身的路徑夾住文字繪製範圍：
        // 就算文字量測誤差或字型在不同手機上寬度不同，也不可能畫到扇形外面
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.arc(0, 0, radius, angle, angle + arc);
        ctx.closePath();
        ctx.clip();
        
        ctx.save();
        ctx.rotate(angle + arc / 2);
        ctx.textAlign = 'right';
        ctx.fillStyle = '#fdfcfa';
        ctx.font = `500 ${fontSize}px "Huninn", "Noto Sans TC", sans-serif`;
        const text = wheelOptions[i].length > maxChars ? wheelOptions[i].slice(0, maxChars) + '...' : wheelOptions[i];
        ctx.fillText(text, radius - 15, 5);
        ctx.restore();
        
        ctx.restore();  // 解除扇形裁切
    }
    
    ctx.restore();
    
    ctx.beginPath();
    ctx.arc(center, center, 18, 0, Math.PI * 2);
    ctx.fillStyle = '#fdfcfa';
    ctx.fill();
    ctx.strokeStyle = '#b8ad9a';
    ctx.lineWidth = 3;
    ctx.stroke();
}

let wheelAngle = 0;
let wheelSpinning = false;

async function spinWheel() {
    if (wheelOptions.length < 2) return alert('請至少新增 2 個選項');
    if (wheelSpinning) return;
    
    wheelSpinning = true;
    const result = document.getElementById('wheel-result');
    result.classList.remove('show');
    
    let winIndex;
    if (forcedWheelResult) {
        winIndex = wheelOptions.findIndex(o => o === forcedWheelResult);
        if (winIndex === -1) winIndex = Math.floor(Math.random() * wheelOptions.length);
    } else {
        winIndex = Math.floor(Math.random() * wheelOptions.length);
    }
    
    const n = wheelOptions.length;
    const arc = (Math.PI * 2) / n;
    
    // 在選項範圍內隨機一個位置（不是正中間）
    // 隨機偏移量：-0.4 到 +0.4 之間（避免太靠近邊緣）
    const randomOffset = (Math.random() - 0.5) * 0.8 * arc;
    const targetAngle = -winIndex * arc - arc / 2 + randomOffset;
    
    const spins = 5 * Math.PI * 2;
    const totalRotation = spins + targetAngle - (wheelAngle % (Math.PI * 2));
    
    const startAngle = wheelAngle;
    const startTime = Date.now();
    const duration = 4000;
    const winnerName = wheelOptions[winIndex];
    
    function animate() {
        const elapsed = Date.now() - startTime;
        const progress = Math.min(elapsed / duration, 1);
        const eased = 1 - Math.pow(1 - progress, 3);
        wheelAngle = startAngle + totalRotation * eased;
        drawWheel(wheelAngle);
        
        if (progress < 1) {
            requestAnimationFrame(animate);
        } else {
            wheelSpinning = false;
            result.textContent = `結果：${winnerName}`;
            result.classList.add('show');
            
            // 儲存結果到 Firestore，讓其他人也能看到
            saveWheelResult(winnerName);
        }
    }
    
    animate();
}

function setForcedResult() {
    const val = document.getElementById('forced-wheel-result').value.trim();
    if (!val) return;
    forcedWheelResult = val;
    document.getElementById('forced-result-status').textContent = `已設定：${val}`;
}

function clearForcedResult() {
    forcedWheelResult = null;
    document.getElementById('forced-wheel-result').value = '';
    document.getElementById('forced-result-status').textContent = '已清除';
}

// ===== 菜單管理（使用 Firestore）=====
async function loadMenus() {
    try {
        const snapshot = await db.collection('menus').orderBy('createdAt', 'desc').get();
        menus = [];
        snapshot.forEach(doc => {
            menus.push({ id: doc.id, ...doc.data() });
        });
    } catch (e) {
        console.error('載入菜單失敗:', e);
        menus = [];
    }
}

// 即時監聽菜單：有人改了菜單或價格，其他人的畫面（下拉選單、🍽 視窗）不用重新整理就會更新
function watchMenus() {
    db.collection('menus').orderBy('createdAt', 'desc').onSnapshot(snapshot => {
        menus = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
        if (currentGatheringData) {
            const ids = currentGatheringData.menuIds || (currentGatheringData.menuId ? [currentGatheringData.menuId] : []);
            currentMenus = ids.map(id => menus.find(m => m.id === id)).filter(Boolean);
            if (screens.gathering.classList.contains('active')) renderGatheringDetail(currentGatheringData);
        }
        if (screens.menu.classList.contains('active')) renderMenuList();
    }, err => console.error('監聽菜單失敗:', err));
}

function updateMenuSelect() {
    const container = document.getElementById('gathering-menu-checkboxes');
    if (menus.length === 0) {
        container.innerHTML = '';
        return;
    }
    container.innerHTML = menus.map(m => `
        <div class="menu-checkbox-item">
            <input type="checkbox" id="menu-cb-${m.id}" value="${m.id}">
            <label for="menu-cb-${m.id}">${m.name}</label>
        </div>
    `).join('');
}

function getSelectedMenuIds() {
    const checkboxes = document.querySelectorAll('#gathering-menu-checkboxes input[type="checkbox"]:checked');
    return Array.from(checkboxes).map(cb => cb.value);
}

// 建立新聚餐時，先勾選這次要參加的家庭群組
function updateFamilySelect() {
    const container = document.getElementById('gathering-family-checkboxes');
    if (familyGroups.length === 0) {
        container.innerHTML = '<p style="color: var(--text-light); font-size: var(--fs-sm);">尚無家庭資料，請先到管理員介面新增</p>';
        return;
    }
    // 預設全部勾選（跟以往「所有家庭都會出現」的行為一致），需要的話再手動取消勾選
    container.innerHTML = familyGroups.map(g => `
        <div class="menu-checkbox-item">
            <input type="checkbox" id="family-cb-${g.id}" value="${g.id}" checked>
            <label for="family-cb-${g.id}">${g.name}</label>
        </div>
    `).join('');
}

function getSelectedFamilyGroupIds() {
    const checkboxes = document.querySelectorAll('#gathering-family-checkboxes input[type="checkbox"]:checked');
    return Array.from(checkboxes).map(cb => cb.value);
}

function renderMenuList() {
    const list = document.getElementById('menu-list');
    if (menus.length === 0) {
        list.innerHTML = '<p class="empty-message">尚無菜單<br><span>點擊上方按鈕建立</span></p>';
        return;
    }
    
    list.innerHTML = menus.map(m => `
        <div class="menu-card">
            <div class="menu-card-title">${m.name}</div>
            <div class="menu-card-info">${m.items ? m.items.length : 0} 個品項</div>
            <div class="menu-card-actions">
                <button class="btn btn-small btn-secondary" onclick="openMenuEditor('${m.id}')">編輯</button>
                <button class="btn btn-small btn-danger" onclick="requestDelete('${m.id}', 'menu')">刪除</button>
            </div>
        </div>
    `).join('');
}

function openMenuEditor(menuId) {
    currentEditMenuId = menuId;
    editingMenuItemIndex = null;
    
    if (menuId) {
        const menu = menus.find(m => m.id === menuId);
        document.getElementById('menu-edit-title').textContent = '編輯菜單';
        document.getElementById('menu-name-input').value = menu ? menu.name : '';
        editMenuItems = menu && menu.items ? menu.items.map(ensureMenuItemId) : [];
    } else {
        document.getElementById('menu-edit-title').textContent = '建立菜單';
        document.getElementById('menu-name-input').value = '';
        editMenuItems = [];
    }
    
    // 保留一份開啟當下的快照，儲存時用來比對哪些品項的價格/名稱被改了，
    // 才能同步更新到正在進行中的點餐
    editMenuItemsOriginal = editMenuItems.map(item => ({ ...item }));
    
    renderEditMenuItems();
    showScreen('menuEdit');
}

// 舊資料的品項沒有 id，補上一個穩定的 id 方便之後比對異動
function ensureMenuItemId(item) {
    if (item.id) return { ...item };
    return { ...item, id: generateMenuItemId() };
}

function generateMenuItemId() {
    return 'item_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
}

function renderEditMenuItems() {
    const list = document.getElementById('menu-items-list');
    if (editMenuItems.length === 0) {
        list.innerHTML = '<p style="color:#9a9285;text-align:center;padding:20px;">尚無品項</p>';
        return;
    }
    
    list.innerHTML = editMenuItems.map((item, i) => {
        if (editingMenuItemIndex === i) {
            return `
                <div class="menu-item-row-editing">
                    <input type="text" class="menu-item-edit-name" id="edit-item-name-${i}"
                        value="${(item.name || '').replace(/"/g, '&quot;')}" placeholder="餐點名稱">
                    <input type="number" class="menu-item-edit-price" id="edit-item-price-${i}"
                        value="${item.price !== null && item.price !== undefined ? item.price : ''}" placeholder="價格" min="0">
                    <button class="btn-icon-confirm" onclick="confirmEditMenuItem(${i})" title="儲存">✓</button>
                    <button class="btn-icon-cancel" onclick="cancelEditMenuItem()" title="取消">×</button>
                </div>
            `;
        }
        return `
            <div class="menu-item-row">
                <span class="menu-item-name">${item.name}</span>
                <span class="menu-item-price">${item.price ? '$' + item.price : '-'}</span>
                <button class="btn-icon-edit" onclick="startEditMenuItem(${i})" title="修改價格/名稱">✎</button>
                <button class="btn-remove-order" onclick="removeEditMenuItem(${i})" title="刪除">×</button>
            </div>
        `;
    }).join('');
}

function startEditMenuItem(index) {
    editingMenuItemIndex = index;
    renderEditMenuItems();
    const nameInput = document.getElementById(`edit-item-name-${index}`);
    if (nameInput) { nameInput.focus(); nameInput.select(); }
}

function cancelEditMenuItem() {
    editingMenuItemIndex = null;
    renderEditMenuItems();
}

function confirmEditMenuItem(index) {
    const nameInput = document.getElementById(`edit-item-name-${index}`);
    const priceInput = document.getElementById(`edit-item-price-${index}`);
    const name = nameInput.value.trim();
    if (!name) { alert('請輸入餐點名稱'); return; }
    const price = priceInput.value !== '' ? parseInt(priceInput.value) : null;
    
    editMenuItems[index] = { ...editMenuItems[index], name, price };
    editingMenuItemIndex = null;
    renderEditMenuItems();
}

function addMenuItem() {
    const nameInput = document.getElementById('new-item-name');
    const priceInput = document.getElementById('new-item-price');
    const name = nameInput.value.trim();
    const price = priceInput.value ? parseInt(priceInput.value) : null;
    
    if (!name) return;
    
    editMenuItems.push({ id: generateMenuItemId(), name, price });
    renderEditMenuItems();
    nameInput.value = '';
    priceInput.value = '';
    nameInput.focus();
}

// 批次調價：所有價格大於 0 的品項加上（或減去）指定金額，0 元／未填價格的品項（例如附餐）不動
function bulkAdjustMenuPrices() {
    const input = document.getElementById('bulk-adjust-amount');
    const amount = parseInt(input.value);
    if (isNaN(amount) || amount === 0) return alert('請輸入要調整的金額，例如 20 或 -10');

    const targets = editMenuItems.filter(item => item.price && item.price > 0);
    if (targets.length === 0) return alert('這份菜單沒有可以調價的品項');

    const skipped = editMenuItems.length - targets.length;
    if (!confirm(`將 ${targets.length} 個品項的價格${amount > 0 ? '上調' : '下調'} $${Math.abs(amount)}` +
                 `${skipped > 0 ? `（${skipped} 個 0 元／未標價品項不動）` : ''}，確定嗎？\n\n按下「儲存菜單」後才會正式生效。`)) return;

    editMenuItems = editMenuItems.map(item =>
        item.price && item.price > 0 ? { ...item, price: Math.max(0, item.price + amount) } : item
    );
    editingMenuItemIndex = null;
    input.value = '';
    renderEditMenuItems();
}

// ===== 菜單表格匯入／匯出 =====
let importRows = [];

function openMenuImport() {
    importRows = [];
    document.getElementById('menu-import-text').value = '';
    document.getElementById('menu-import-file').value = '';
    // 新菜單預設「取代」，已有品項也預設取代（同名品項會保留，改價會同步到進行中的點餐）
    document.querySelector('input[name="import-mode"][value="replace"]').checked = true;
    renderImportPreview();
    showModal('menuImport');
}

// 文字 → 二維陣列：Excel／試算表複製貼上是 Tab 分隔，CSV 是逗號分隔（支援雙引號）
function textToRows(text) {
    text = String(text || '').replace(/^\uFEFF/, '');
    return text.split(/\r?\n/).map(line => {
        if (line.includes('\t')) return line.split('\t');
        const cells = []; let cur = '', q = false;
        for (let i = 0; i < line.length; i++) {
            const ch = line[i];
            if (q) {
                if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
                else if (ch === '"') q = false;
                else cur += ch;
            } else if (ch === '"') q = true;
            else if (ch === ',') { cells.push(cur); cur = ''; }
            else cur += ch;
        }
        cells.push(cur);
        return cells;
    });
}

// 把「NT$380」「$ 1,200」「380元」轉成數字；不是價格就回傳 null
function parsePriceCell(v) {
    if (typeof v === 'number') return Math.round(v);
    const t = String(v == null ? '' : v).replace(/NT\$|NTD|\$|元|,|\s/gi, '');
    return /^\d+$/.test(t) ? parseInt(t, 10) : null;
}

// 二維陣列 → [{name, price}]：名稱取第一個「不是價格」的欄位，價格取最後一個數字欄位；
// 只有一欄時，也能處理「烤雞排燉飯 NT$380」這種整行文字
function parseMenuRows(rows) {
    const HEADER = /^(名稱|品名|品項|餐點|菜名|name|item)$/i;
    const out = new Map();
    rows.forEach(r => {
        let cells = (r || []).map(c => (c == null ? '' : c));
        if (cells.filter(c => String(c).trim() !== '').length === 1) {
            const m = String(cells.find(c => String(c).trim() !== '')).trim()
                .match(/^(.*?)[\s:：]*(?:NT\$|\$)?\s*(\d[\d,]*)\s*元?$/i);
            if (m && m[1].trim()) cells = [m[1], m[2]];
        }
        let name = '', price = null;
        cells.forEach(c => {
            const p = parsePriceCell(c);
            if (p !== null) price = p;
            else if (!name && String(c).trim()) name = String(c).trim();
        });
        if (!name || HEADER.test(name)) return;
        out.set(name, { name, price });   // 同名重複出現時以最後一筆為準
    });
    const list = [...out.values()];
    // 大部分品項都有價格時，沒有價格的那幾行多半是標題（例如「商業午餐 Lunch Special」），直接略過
    const priced = list.filter(r => r.price !== null);
    return priced.length >= list.length / 2 ? priced : list;
}

function setImportRows(rows) { importRows = rows; renderImportPreview(); }

function renderImportPreview() {
    const box = document.getElementById('menu-import-preview');
    const btn = document.getElementById('confirm-menu-import');
    btn.disabled = importRows.length === 0;
    if (importRows.length === 0) { box.innerHTML = ''; return; }
    const existing = new Map(editMenuItems.map(i => [String(i.name).trim(), i]));
    let added = 0, changed = 0;
    const list = importRows.map(r => {
        const ex = existing.get(r.name);
        let tag = '';
        if (!ex) { added++; tag = '<span class="import-tag new">新</span>'; }
        else if ((ex.price ?? null) !== (r.price ?? null)) { changed++; tag = `<span class="import-tag changed">$${priceVal(ex.price) === '' ? '-' : ex.price} →</span>`; }
        return `<div class="import-row"><span class="import-name">${esc(r.name)}</span>${tag}<span class="import-price">${r.price === null ? '未標價' : '$' + r.price}</span></div>`;
    }).join('');
    const mode = document.querySelector('input[name="import-mode"]:checked').value;
    const removed = mode === 'replace' ? editMenuItems.filter(i => !importRows.some(r => r.name === String(i.name).trim())).length : 0;
    box.innerHTML = `<div class="import-summary">共 ${importRows.length} 項：新增 ${added}、改價 ${changed}${removed ? `、移除 ${removed}` : ''}</div>${list}`;
}

async function handleMenuImportFile(e) {
    const file = e.target.files[0];
    if (!file) return;
    try {
        if (/\.xlsx?$/i.test(file.name)) {
            await loadSheetJs();
            const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
            const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: '' });
            setImportRows(parseMenuRows(rows));
        } else {
            const buf = await file.arrayBuffer();
            let text;
            // Excel 在台灣的電腦另存 CSV 常是 Big5 編碼，UTF-8 解不開時自動改用 Big5
            try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); }
            catch (_) { text = new TextDecoder('big5').decode(buf); }
            setImportRows(parseMenuRows(textToRows(text)));
        }
        document.getElementById('menu-import-text').value = '';
        if (importRows.length === 0) alert('檔案裡找不到餐點，請確認有「名稱」和「價格」兩欄');
    } catch (err) {
        console.error('讀取檔案失敗:', err);
        alert('讀取檔案失敗：' + err.message);
    }
}

function loadSheetJs() {
    if (window.XLSX) return Promise.resolve();
    return new Promise((resolve, reject) => {
        const sc = document.createElement('script');
        sc.src = 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js';
        sc.onload = resolve;
        sc.onerror = () => reject(new Error('無法載入 Excel 讀取工具，請改用 CSV 或直接貼上'));
        document.head.appendChild(sc);
    });
}

function applyMenuImport() {
    if (importRows.length === 0) return;
    const mode = document.querySelector('input[name="import-mode"]:checked').value;
    // 同名品項沿用原本的 id，這樣「儲存菜單」時改過的價格會同步到進行中的點餐
    const byName = new Map(editMenuItems.map(i => [String(i.name).trim(), i]));
    if (mode === 'replace') {
        editMenuItems = importRows.map(r => {
            const ex = byName.get(r.name);
            return ex ? { ...ex, name: r.name, price: r.price } : { id: generateMenuItemId(), name: r.name, price: r.price };
        });
    } else {
        importRows.forEach(r => {
            const ex = byName.get(r.name);
            if (ex) ex.price = r.price;
            else editMenuItems.push({ id: generateMenuItemId(), name: r.name, price: r.price });
        });
        editMenuItems = editMenuItems.map(i => ({ ...i }));
    }
    editingMenuItemIndex = null;
    renderEditMenuItems();
    hideModal('menuImport');
    alert(`已匯入 ${importRows.length} 項，記得按下方「儲存菜單」才會生效`);
}

function exportMenuCsv() {
    if (editMenuItems.length === 0) return alert('這份菜單還沒有品項');
    const q = v => /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v);
    const csv = '\uFEFF名稱,價格\r\n' + editMenuItems.map(i => `${q(i.name)},${priceVal(i.price)}`).join('\r\n') + '\r\n';
    const name = (document.getElementById('menu-name-input').value.trim() || '菜單').replace(/[\\/:*?"<>|]/g, '');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = `${name}.csv`;
    document.body.appendChild(a); a.click();
    setTimeout(() => { a.remove(); URL.revokeObjectURL(a.href); }, 1000);
}

function removeEditMenuItem(index) {
    editMenuItems.splice(index, 1);
    if (editingMenuItemIndex === index) editingMenuItemIndex = null;
    else if (editingMenuItemIndex !== null && editingMenuItemIndex > index) editingMenuItemIndex--;
    renderEditMenuItems();
}

async function saveMenu() {
    const name = document.getElementById('menu-name-input').value.trim();
    if (!name) return alert('請輸入菜單名稱');

    // 儲存前先把「還沒按確認」的內容一併收進來，避免最後一筆被漏掉：
    // 1) 正在行內編輯、還沒按 ✓ 的品項
    if (editingMenuItemIndex !== null) {
        const nameEl = document.getElementById(`edit-item-name-${editingMenuItemIndex}`);
        const priceEl = document.getElementById(`edit-item-price-${editingMenuItemIndex}`);
        if (nameEl && nameEl.value.trim()) {
            editMenuItems[editingMenuItemIndex] = {
                ...editMenuItems[editingMenuItemIndex],
                name: nameEl.value.trim(),
                price: priceEl && priceEl.value !== '' ? parseInt(priceEl.value) : null
            };
        }
        editingMenuItemIndex = null;
    }
    // 2) 已經打好名稱、但還沒按「新增餐點」的新品項
    const pendingName = document.getElementById('new-item-name').value.trim();
    if (pendingName) {
        const pendingPriceVal = document.getElementById('new-item-price').value;
        editMenuItems.push({
            id: generateMenuItemId(),
            name: pendingName,
            price: pendingPriceVal ? parseInt(pendingPriceVal) : null
        });
        document.getElementById('new-item-name').value = '';
        document.getElementById('new-item-price').value = '';
    }

    // 找出價格或名稱有變動的品項（用 id 比對開啟編輯器時的快照）
    const changedItems = [];
    editMenuItems.forEach(item => {
        const original = editMenuItemsOriginal.find(o => o.id === item.id);
        if (!original) return;
        const oldPrice = original.price !== null && original.price !== undefined ? original.price : null;
        const newPrice = item.price !== null && item.price !== undefined ? item.price : null;
        if (original.name !== item.name || oldPrice !== newPrice) {
            changedItems.push({ oldName: original.name, newName: item.name, newPrice: newPrice });
        }
    });
    
    try {
        if (currentEditMenuId) {
            // 更新現有菜單
            await db.collection('menus').doc(currentEditMenuId).update({
                name: name,
                items: editMenuItems
            });
            // 同步更新所有使用這份菜單、正在進行中的點餐
            if (changedItems.length > 0) {
                await syncMenuChangesToGatherings(currentEditMenuId, changedItems);
            }
        } else {
            // 建立新菜單
            await db.collection('menus').add({
                name: name,
                items: editMenuItems,
                createdAt: firebase.firestore.FieldValue.serverTimestamp()
            });
        }
        
        await loadMenus();
        showScreen('menu');
        renderMenuList();
    } catch (e) {
        console.error('儲存菜單失敗:', e);
        alert('儲存失敗：' + e.message);
    }
}

// 將菜單品項的名稱/價格異動，同步套用到所有使用此菜單、狀態為「進行中」的點餐紀錄
async function syncMenuChangesToGatherings(menuId, changedItems) {
    try {
        const snap = await db.collection('gatherings').where('status', '==', 'active').get();
        const jobs = [];
        
        snap.forEach(doc => {
            const data = doc.data();
            // 已結單的聚餐金額已經定案，不跟著菜單改價
            if (data.orderStatus === 'closed') return;
            const menuIds = data.menuIds || (data.menuId ? [data.menuId] : []);
            if (!menuIds.includes(menuId)) return;
            
            // 每場聚餐用 transaction 改，避免改價的同時有人在點餐而互相蓋掉
            const ref = db.collection('gatherings').doc(doc.id);
            jobs.push(db.runTransaction(async tx => {
                const fresh = (await tx.get(ref)).data() || {};
                if (fresh.orderStatus === 'closed') return;
                const orders = fresh.orders || {};
                let changed = false;
                Object.values(orders).forEach(arr => {
                    if (!Array.isArray(arr)) return;
                    arr.forEach(o => {
                        if (!o || !o.name) return;
                        const match = changedItems.find(c => c.oldName === o.name);
                        if (match) {
                            o.name = match.newName;
                            o.price = match.newPrice !== null ? match.newPrice : '';
                            changed = true;
                        }
                    });
                });
                if (changed) tx.update(ref, { orders });
            }));
        });
        
        await Promise.all(jobs);
    } catch (e) {
        console.error('同步點餐資料失敗:', e);
        alert('菜單已儲存，但同步更新進行中的點餐時發生錯誤：' + e.message);
    }
}

// ===== 管理員 =====
function adminLogin(e) {
    e.preventDefault();
    const pw = document.getElementById('admin-password').value;
    if (pw === ADMIN_PASSWORD) {
        hideModal('admin');
        document.getElementById('admin-password').value = '';
        showScreen('admin');
        loadAdminGatherings();
        renderFamilyManageList();
    } else { alert('密碼錯誤'); }
}

function superAdminLogin(e) {
    e.preventDefault();
    const pw = document.getElementById('super-admin-password').value;
    if (pw === SUPER_ADMIN_PASSWORD) {
        isSuperAdmin = true;
        hideModal('superAdmin');
        document.getElementById('super-admin-password').value = '';
        showScreen('superAdmin');
        loadSuperAdminGatherings();
    } else { alert('密碼錯誤'); }
}

async function loadAdminGatherings() {
    const list = document.getElementById('admin-gathering-list');
    try {
        const snap = await db.collection('gatherings').orderBy('createdAt', 'desc').get();
        if (snap.empty) { list.innerHTML = '<p class="empty-message">沒有聚餐紀錄</p>'; return; }
        list.innerHTML = '';
        snap.forEach(doc => list.appendChild(createGatheringCard(doc.id, doc.data(), true)));
    } catch (e) { console.error(e); }
}

async function loadSuperAdminGatherings() {
    const list = document.getElementById('super-admin-gathering-list');
    try {
        const snap = await db.collection('gatherings').orderBy('createdAt', 'desc').get();
        if (snap.empty) { list.innerHTML = '<p class="empty-message">沒有聚餐紀錄</p>'; return; }
        list.innerHTML = '';
        snap.forEach(doc => {
            const card = createGatheringCard(doc.id, doc.data(), true);
            list.appendChild(card);
        });
    } catch (e) { console.error(e); }
}

async function toggleGatheringStatus(id, status) {
    await db.collection('gatherings').doc(id).update({ status: status === 'active' ? 'archived' : 'active' });
    loadAdminGatherings();
    loadSuperAdminGatherings();
    loadGatherings();
}

// ===== 家庭成員管理 =====
let editingFamilyId = null;
let editingMembers = [];
let editingMemberIndex = null;  // 目前正在被行內編輯姓名的成員索引

function renderFamilyManageList() {
    const list = document.getElementById('family-manage-list');
    if (!list) return;
    
    if (familyGroups.length === 0) {
        list.innerHTML = '<p class="empty-message">尚無家庭資料</p>';
        return;
    }
    
    list.innerHTML = familyGroups.map(group => `
        <div class="family-manage-card">
            <div class="family-manage-header">
                <span class="family-manage-name">${group.name}</span>
                <div class="family-manage-actions-row">
                    <button class="btn btn-ghost" onclick="openFamilyEditor('${group.id}')">編輯</button>
                    <button class="btn btn-ghost" onclick="requestDeleteFamily('${group.id}')">刪除</button>
                </div>
            </div>
            <div class="family-manage-members">
                ${group.members.map(m => `<span class="family-member-tag">${m.name}</span>`).join('')}
            </div>
        </div>
    `).join('');
}

function openFamilyEditor(familyId) {
    editingFamilyId = familyId;
    editingMemberIndex = null;
    
    if (familyId) {
        // 編輯現有家庭
        const family = familyGroups.find(g => g.id === familyId);
        if (!family) return;
        document.getElementById('family-modal-title').textContent = '編輯家庭';
        document.getElementById('family-name-input').value = family.name;
        editingMembers = family.members.map(m => ({ ...m }));
    } else {
        // 新增家庭
        document.getElementById('family-modal-title').textContent = '新增家庭';
        document.getElementById('family-name-input').value = '';
        editingMembers = [];
    }
    
    renderEditingMembers();
    showModal('family');
}

function renderEditingMembers() {
    const list = document.getElementById('family-members-list');
    if (editingMembers.length === 0) {
        list.innerHTML = '<p style="color: var(--text-light); font-size: var(--fs-sm);">尚無成員，請新增</p>';
        return;
    }
    
    list.innerHTML = editingMembers.map((m, i) => {
        if (editingMemberIndex === i) {
            return `
                <div class="family-member-edit-item-editing">
                    <input type="text" class="family-member-edit-name-input" id="edit-member-name-${i}"
                        value="${(m.name || '').replace(/"/g, '&quot;')}" placeholder="成員姓名">
                    <button class="btn-icon-confirm" onclick="confirmEditMember(${i})" title="儲存">✓</button>
                    <button class="btn-icon-cancel" onclick="cancelEditMember()" title="取消">×</button>
                </div>
            `;
        }
        return `
            <div class="family-member-edit-item">
                <span>${m.name}</span>
                <div class="family-member-edit-actions">
                    <button class="btn-icon-edit" onclick="startEditMember(${i})" title="修改姓名">✎</button>
                    <button class="btn-icon-delete-member" onclick="removeEditingMember(${i})" title="刪除">×</button>
                </div>
            </div>
        `;
    }).join('');
}

function startEditMember(index) {
    editingMemberIndex = index;
    renderEditingMembers();
    const input = document.getElementById(`edit-member-name-${index}`);
    if (input) { input.focus(); input.select(); }
}

function cancelEditMember() {
    editingMemberIndex = null;
    renderEditingMembers();
}

function confirmEditMember(index) {
    const input = document.getElementById(`edit-member-name-${index}`);
    const name = input.value.trim();
    if (!name) { alert('請輸入成員姓名'); return; }
    
    editingMembers[index] = { ...editingMembers[index], name };
    editingMemberIndex = null;
    renderEditingMembers();
}

function addEditMember() {
    const input = document.getElementById('new-member-name');
    const name = input.value.trim();
    if (!name) return;
    
    const newId = generateMemberId();
    editingMembers.push({ id: newId, name: name });
    renderEditingMembers();
    input.value = '';
}

function removeEditingMember(index) {
    editingMembers.splice(index, 1);
    if (editingMemberIndex === index) editingMemberIndex = null;
    else if (editingMemberIndex !== null && editingMemberIndex > index) editingMemberIndex--;
    renderEditingMembers();
}

async function saveFamily() {
    const name = document.getElementById('family-name-input').value.trim();
    if (!name) return alert('請輸入家庭名稱');
    if (editingMembers.length === 0) return alert('請至少新增一位成員');
    
    if (editingFamilyId) {
        // 更新現有家庭
        const index = familyGroups.findIndex(g => g.id === editingFamilyId);
        if (index !== -1) {
            familyGroups[index].name = name;
            familyGroups[index].members = editingMembers;
        }
    } else {
        // 新增家庭
        const newId = generateFamilyId();
        familyGroups.push({
            id: newId,
            name: name,
            members: editingMembers
        });
    }
    
    await saveFamilyGroups();
    hideModal('family');
    renderFamilyManageList();
}

function requestDeleteFamily(familyId) {
    const family = familyGroups.find(g => g.id === familyId);
    if (!family) return;
    
    if (!confirm(`確定要刪除「${family.name}」嗎？此操作無法復原。`)) return;
    
    const index = familyGroups.findIndex(g => g.id === familyId);
    if (index !== -1) {
        familyGroups.splice(index, 1);
        saveFamilyGroups();
        renderFamilyManageList();
    }
}

// ===== 全域函式 =====
window.toggleGroup = toggleGroup;
window.toggleSummarySort = toggleSummarySort;
window.updateAttendance = updateAttendance;
window.updateSingleOrder = updateSingleOrder;
window.addOrder = addOrder;
window.removeOrder = removeOrder;
window.removeWheelOption = removeWheelOption;
window.toggleGatheringStatus = toggleGatheringStatus;
window.requestDelete = requestDelete;
window.openMenuEditor = openMenuEditor;
window.removeEditMenuItem = removeEditMenuItem;
window.startEditMenuItem = startEditMenuItem;
window.cancelEditMenuItem = cancelEditMenuItem;
window.confirmEditMenuItem = confirmEditMenuItem;
window.showMenuSuggestions = showMenuSuggestions;
window.selectSuggestion = selectSuggestion;
window.handleInputBlur = handleInputBlur;
window.openMenuPicker = openMenuPicker;
window.openFamilyEditor = openFamilyEditor;
window.removeEditingMember = removeEditingMember;
window.startEditMember = startEditMember;
window.cancelEditMember = cancelEditMember;
window.confirmEditMember = confirmEditMember;
window.requestDeleteFamily = requestDeleteFamily;
