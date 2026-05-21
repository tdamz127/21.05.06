let currentAddingAd = null;
let addUsdtModal = null;

// --- QUẢN LÝ LƯU TRỮ TRẠNG THÁI NÚT AUTO TĂNG U ---
window.getAutoAddUsdtAds = function() {
    try { return new Set(JSON.parse(localStorage.getItem('autoAddUsdtAds') || '[]')); } 
    catch(e) { return new Set(); }
};
window.setAutoAddUsdtAds = function(setObj) {
    localStorage.setItem('autoAddUsdtAds', JSON.stringify(Array.from(setObj)));
    window.autoAddUsdtAds = setObj;
};
window.autoAddUsdtAds = window.getAutoAddUsdtAds();

// --- HÀM XỬ LÝ CHUNG: BỔ SUNG USDT VÀO QUẢNG CÁO ---
window.doAddUsdtToAd = async function(adObj, addAmount) {
    const proxyConfig = {
        ip: document.getElementById('proxyIp') ? document.getElementById('proxyIp').value.trim() : "",
        port: document.getElementById('proxyPort') ? document.getElementById('proxyPort').value.trim() : "",
        user: document.getElementById('proxyUser') ? document.getElementById('proxyUser').value.trim() : "",
        pass: document.getElementById('proxyPass') ? document.getElementById('proxyPass').value.trim() : ""
    };

    try {
        const resInfo = await fetch('/api/ad_info', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ group: currentGroup, account_index: selectedAccountIndex, proxy: proxyConfig, itemId: adObj.id })
        });
        const infoData = await resInfo.json();
        if (infoData.status !== 'success') return {success: false, message: infoData.message};
        const adDetails = infoData.data;

        const resPay = await fetch('/api/payments', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ group: currentGroup, account_index: selectedAccountIndex, proxy: proxyConfig })
        });
        const payData = await resPay.json();

        let validPaymentIds = [];
        if (payData.status === 'success' && Array.isArray(payData.data)) {
            const userPayments = payData.data;
            if (adDetails.paymentTerms && adDetails.paymentTerms.length > 0) {
                adDetails.paymentTerms.forEach(pt => { if (pt.id && pt.id !== "-1" && userPayments.find(up => up.id == pt.id)) validPaymentIds.push(pt.id.toString()); });
            }
            if (validPaymentIds.length === 0) {
                (adDetails.payments || []).forEach(pType => {
                    const match = userPayments.find(p => p.paymentType == pType);
                    if (match) validPaymentIds.push(match.id.toString());
                });
            }
        }
        validPaymentIds = [...new Set(validPaymentIds)].slice(0, 5);
        if(validPaymentIds.length === 0) return {success: false, message: "Không tìm thấy PTTT hợp lệ"};

        const pref = adDetails.tradingPreferenceSet || {};
        const buildPref = {
            hasUnPostAd: (pref.hasUnPostAd || 0).toString(), isKyc: (pref.isKyc || 0).toString(),
            isEmail: (pref.isEmail || 0).toString(), isMobile: (pref.isMobile || 0).toString(),
            hasRegisterTime: (pref.hasRegisterTime || 0).toString(), registerTimeThreshold: (pref.registerTimeThreshold || 0).toString(),
            hasOrderFinishNumberDay30: (pref.hasOrderFinishNumberDay30 || 0).toString(), orderFinishNumberDay30: (pref.orderFinishNumberDay30 || 0).toString(),
            hasCompleteRateDay30: (pref.hasCompleteRateDay30 || 0).toString(), completeRateDay30: (pref.completeRateDay30 || 0).toString(),
            hasNationalLimit: (pref.hasNationalLimit || 0).toString(), nationalLimit: pref.nationalLimit || ""
        };

        const currentLeft = parseFloat(adDetails.lastQuantity || 0);
        const newQuantity = currentLeft + addAmount;

        const modifyPayload = {
            id: adDetails.id.toString(),
            priceType: adDetails.priceType.toString(),
            premium: adDetails.premium ? adDetails.premium.toString() : "0",
            price: adDetails.price.toString(),
            minAmount: adDetails.minAmount.toString(),
            maxAmount: adDetails.maxAmount.toString(),
            remark: adDetails.remark || "",
            tradingPreferenceSet: buildPref,
            paymentIds: validPaymentIds,
            actionType: "MODIFY",
            quantity: newQuantity.toFixed(2), 
            paymentPeriod: adDetails.paymentPeriod ? adDetails.paymentPeriod.toString() : "15"
        };

        const resUpdate = await fetch('/api/relist_ad', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                group: currentGroup,
                account_index: selectedAccountIndex,
                proxy: proxyConfig,
                payload: modifyPayload
            })
        });
        const data = await resUpdate.json();
        
        if(data.status === 'success') {
            return {success: true};
        } else {
            return {success: false, message: data.message};
        }
    } catch(e) {
        return {success: false, message: e.message};
    }
};

window.renderOnlineAds = function() {
    const tbody = document.getElementById('onlineAdsBodyOrdersTab');
    if(!tbody) return;
    
    const onlineAds = window.myPersonalAds_OrdersTab.filter(ad => parseInt(ad.status) === 10);
    
    // SẮP XẾP: MUA -> BÁN, Mốc 1 -> 2 -> 3
    onlineAds.sort((a, b) => {
        if (a.side !== b.side) return a.side - b.side; 
        let tierA = parseInt(typeof window.getAdTier === 'function' ? window.getAdTier(a.id) : (localStorage.getItem('ad_tier_' + a.id) || "1"));
        let tierB = parseInt(typeof window.getAdTier === 'function' ? window.getAdTier(b.id) : (localStorage.getItem('ad_tier_' + b.id) || "1"));
        return tierA - tierB;
    });

    window.autoUpdateAds = window.getAutoUpdateAds();
    window.autoAddUsdtAds = window.getAutoAddUsdtAds();

    if(onlineAds.length === 0) {
        tbody.innerHTML = '<tr><td colspan="6" class="text-center text-muted py-4">Không có quảng cáo nào đang Online</td></tr>';
        if(document.getElementById('timeRefreshOnlineAds')) document.getElementById('timeRefreshOnlineAds').innerText = window.getTimestampStr();
        return;
    }

    tbody.innerHTML = '';
    onlineAds.forEach(ad => {
        const updateDateStr = ad.updateDate ? (new Date(parseInt(ad.updateDate)).toLocaleTimeString('vi-VN') + ' ' + new Date(parseInt(ad.updateDate)).toLocaleDateString('vi-VN')) : '--';
        const sideHtml = ad.side === 0 ? '<span class="badge bg-success" style="font-size: 12.5px; padding: 5px 8px;">MUA</span>' : '<span class="badge bg-danger" style="font-size: 12.5px; padding: 5px 8px;">BÁN</span>';

        let paymentNames = (ad.payments || []).map(pId => { return (typeof PAYMENT_METHODS !== 'undefined' && PAYMENT_METHODS[pId]) ? PAYMENT_METHODS[pId] : `Bank (${pId})`; }).join(', ');

        let actionHtml = `
            <div class="btn-group">
                <button class="btn btn-sm btn-outline-success btn-add-u-ext fw-bold" data-id="${ad.id}" title="Tăng USDT" style="font-size: 13px; padding: 5px 10px;"><i class="fas fa-plus"></i> Tăng U</button>
                <button class="btn btn-sm btn-outline-primary btn-edit-ad-ext fw-bold" data-id="${ad.id}" title="Sửa Quảng Cáo" style="font-size: 13px; padding: 5px 10px;"><i class="fas fa-edit"></i> Sửa</button>
                <button class="btn btn-sm btn-outline-danger btn-offline-ad-ext fw-bold" data-id="${ad.id}" title="Tắt Quảng Cáo" style="font-size: 13px; padding: 5px 10px;"><i class="fas fa-power-off"></i> Tắt</button>
            </div>
        `;

        let isChecked = window.autoUpdateAds.has(ad.id.toString());
        let isUChecked = window.autoAddUsdtAds.has(ad.id.toString());
        let assignedTier = "1";
        if (typeof window.getAdTier === 'function') {
            assignedTier = window.getAdTier(ad.id);
        } else {
            assignedTier = localStorage.getItem('ad_tier_' + ad.id) || "1";
        }
        
        // CỘT TRẠNG THÁI: Tách Trái (Online/Mốc) - Phải (Các Switch Auto)
        let autoHtml = `
            <div class="d-flex align-items-center justify-content-center gap-3">
                <div class="d-flex flex-column align-items-center">
                    <div class="mb-2"><span class="badge bg-success" style="font-size: 12px; padding: 5px 8px;">Online</span></div>
                    <div><span class="badge bg-light text-primary border border-primary" style="font-size: 12px; padding: 4px 8px;">Mốc ${assignedTier}</span></div>
                </div>
                <div class="d-flex flex-column align-items-start">
                    <div class="form-check form-switch mb-2 d-flex align-items-center p-0">
                        <input class="form-check-input auto-price-switch-ext m-0" type="checkbox" id="auto_ord_${ad.id}" data-id="${ad.id}" style="float:none; width: 32px; height: 18px;" ${isChecked ? 'checked' : ''}>
                        <label class="form-check-label text-secondary ms-2 fw-bold" style="font-size:12px; cursor: pointer;" for="auto_ord_${ad.id}">Auto sửa giá</label>
                    </div>
                    <div class="form-check form-switch m-0 d-flex align-items-center p-0">
                        <input class="form-check-input auto-u-switch-ext m-0" type="checkbox" id="auto_u_${ad.id}" data-id="${ad.id}" style="float:none; width: 32px; height: 18px;" ${isUChecked ? 'checked' : ''}>
                        <label class="form-check-label text-secondary ms-2 fw-bold" style="font-size:12px; cursor: pointer;" for="auto_u_${ad.id}">Auto tăng U</label>
                    </div>
                </div>
            </div>
        `;

        let priceFloat = parseFloat(ad.price);
        let minFiat = parseFloat(ad.minAmount);
        let maxFiat = parseFloat(ad.maxAmount);
        let minUsdt = priceFloat > 0 ? (minFiat / priceFloat).toFixed(2) : 0;
        let maxUsdt = priceFloat > 0 ? (maxFiat / priceFloat).toFixed(2) : 0;
        let frozen = ad.frozenQuantity ? parseFloat(ad.frozenQuantity) : 0;
        let displayQty = parseFloat(ad.lastQuantity || 0);

        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td class="align-middle py-2">
                <div class="fw-bold text-dark" style="font-size: 14.5px;">${ad.id}</div>
                <div class="text-secondary mt-1" style="font-size: 12px;"><i class="fas fa-sync"></i> ${updateDateStr}</div>
            </td>
            <td class="align-middle py-2 text-center">
                <div class="mb-1">${sideHtml}</div>
                <div class="fw-bold text-secondary" style="font-size: 13px;">${ad.tokenId}/${ad.currencyId}</div>
            </td>
            <td class="align-middle py-2">
                <div class="price-text text-dark fw-bold" id="ad_price_ord_${ad.id}" style="font-size: 17px;">${priceFloat.toLocaleString()}</div>
                <div class="mt-1" style="font-size: 12.5px; color: #848e9c; max-width: 180px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;" title="${paymentNames}">${paymentNames}</div>
            </td>
            <td class="align-middle py-2">
                <div class="fw-bold text-dark" style="font-size: 15.5px;">${displayQty.toLocaleString()} USDT ${frozen > 0 ? `<span class="text-danger fw-normal ms-1" style="font-size: 12.5px;">(${frozen.toLocaleString()} khóa)</span>` : ''}</div>
                <div class="text-secondary mt-1" style="font-size: 13.5px;">
                    ${minFiat.toLocaleString()} - ${maxFiat.toLocaleString()} ${ad.currencyId} 
                    <span class="text-primary ms-1" style="font-size: 12.5px;">(~ ${parseFloat(minUsdt).toLocaleString()} - ${parseFloat(maxUsdt).toLocaleString()} $)</span>
                </div>
            </td>
            <td class="align-middle py-2">${autoHtml}</td>
            <td class="align-middle text-end py-2">${actionHtml}</td>
        `;
        tbody.appendChild(tr);
    });

    if(document.getElementById('timeRefreshOnlineAds')) document.getElementById('timeRefreshOnlineAds').innerText = window.getTimestampStr();

    tbody.querySelectorAll('.btn-offline-ad-ext').forEach(btn => {
        btn.addEventListener('click', async (e) => {
            const itemId = e.currentTarget.dataset.id;
            e.currentTarget.innerHTML = '<i class="fas fa-spinner fa-spin"></i>';
            e.currentTarget.disabled = true;
            try {
                const proxyConfig = { ip: document.getElementById('proxyIp') ? document.getElementById('proxyIp').value.trim() : "", port: document.getElementById('proxyPort') ? document.getElementById('proxyPort').value.trim() : "", user: document.getElementById('proxyUser') ? document.getElementById('proxyUser').value.trim() : "", pass: document.getElementById('proxyPass') ? document.getElementById('proxyPass').value.trim() : "" };
                const res = await fetch('/api/cancel_ad', {
                    method: 'POST', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ group: currentGroup, account_index: selectedAccountIndex, proxy: proxyConfig, itemId: itemId, item_id: itemId, payload: { itemId: itemId } })
                });
                const d = await res.json();
                if(d.status === 'success') {
                    showToast(`Đã tắt quảng cáo ${itemId}`, 'success');
                    let currentSet = window.getAutoUpdateAds();
                    currentSet.delete(itemId.toString());
                    window.setAutoUpdateAds(currentSet);
                    
                    let currentUSet = window.getAutoAddUsdtAds();
                    currentUSet.delete(itemId.toString());
                    window.setAutoAddUsdtAds(currentUSet);
                    
                    window.fetchMyAdsBackground(); 
                } else { showToast(`Lỗi tắt QC: ${d.message}`, 'danger'); }
            } catch(err) { showToast('Lỗi kết nối', 'danger'); }
        });
    });

    tbody.querySelectorAll('.btn-edit-ad-ext').forEach(btn => {
        btn.addEventListener('click', () => {
            showToast('Vui lòng sang tab QUẢNG CÁO để chỉnh sửa thông số!', 'info');
        });
    });

    tbody.querySelectorAll('.auto-price-switch-ext').forEach(sw => {
        sw.addEventListener('change', (e) => {
            const adIdStr = e.target.dataset.id.toString();
            let currentSet = window.getAutoUpdateAds();
            if(e.target.checked) {
                currentSet.add(adIdStr);
                showToast(`BẬT Auto cập nhật giá cho QC ${adIdStr}`, 'success');
            } else {
                currentSet.delete(adIdStr);
                showToast(`TẮT Auto cập nhật giá cho QC ${adIdStr}`, 'info');
            }
            window.setAutoUpdateAds(currentSet);
            const mainTabSwitch = document.getElementById(`auto_${adIdStr}`);
            if(mainTabSwitch) mainTabSwitch.checked = e.target.checked;
        });
    });

    // Bắt sự kiện bật tắt Auto Tăng U
    tbody.querySelectorAll('.auto-u-switch-ext').forEach(sw => {
        sw.addEventListener('change', (e) => {
            const adIdStr = e.target.dataset.id.toString();
            let currentSet = window.getAutoAddUsdtAds();
            if(e.target.checked) {
                currentSet.add(adIdStr);
                showToast(`BẬT Auto tăng USDT max cho QC ${adIdStr}`, 'success');
            } else {
                currentSet.delete(adIdStr);
                showToast(`TẮT Auto tăng USDT max cho QC ${adIdStr}`, 'info');
            }
            window.setAutoAddUsdtAds(currentSet);
        });
    });
};

window.fetchMyAdsBackground = async function() {
    const proxyConfig = { ip: document.getElementById('proxyIp') ? document.getElementById('proxyIp').value.trim() : "", port: document.getElementById('proxyPort') ? document.getElementById('proxyPort').value.trim() : "", user: document.getElementById('proxyUser') ? document.getElementById('proxyUser').value.trim() : "", pass: document.getElementById('proxyPass') ? document.getElementById('proxyPass').value.trim() : "" };
    try {
        const response = await fetch('/api/my_ads', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ group: currentGroup, account_index: selectedAccountIndex, proxy: proxyConfig, payload: { tokenId: "USDT", currencyId: "KZT" } })
        });
        const data = await response.json();
        if (data.status === 'success') {
            const items = data.data.items || [];
            window.myPersonalAds_OrdersTab = items;
        }
        if(isOrdersTab) window.renderOnlineAds();
    } catch(e) { console.error("Lỗi lấy QC của tôi", e); }
};

// --- TIẾN TRÌNH NGẦM (BACKGROUND) AUTO TĂNG U MỖI 20 GIÂY ---
if(!window.autoAddUInterval) {
    window.autoAddUInterval = setInterval(async () => {
        if(!window.autoAddUsdtAds || window.autoAddUsdtAds.size === 0) return;
        
        const fundAvailText = document.getElementById('balFundAvail') ? document.getElementById('balFundAvail').innerText.replace(/,/g, '') : "0";
        const fundAvail = parseFloat(fundAvailText) || 0;

        for(let adId of window.autoAddUsdtAds) {
            const ad = (window.myPersonalAds_OrdersTab || []).find(a => a.id === adId && parseInt(a.status) === 10);
            if(!ad) continue;
            
            const currentQty = parseFloat(ad.lastQuantity || 0);
            let maxAddable = 0;
            if (ad.side === 1) { 
                maxAddable = fundAvail - currentQty; // Nếu Bán
            } else {
                maxAddable = 2000 - currentQty; // Nếu Mua
            }
            
            // Chỉ auto cộng khi khoảng cần nạp thêm đủ lớn (trên 5 USDT) để tránh nạp lắt nhắt
            if(maxAddable >= 5) {
                let safeAdd = maxAddable - 0.01;
                if(safeAdd < 0) safeAdd = 0;
                
                const res = await window.doAddUsdtToAd(ad, safeAdd);
                if(res.success) {
                    showToast(`Hệ thống tự động nạp MAX USDT cho QC ${ad.id}`, 'success');
                    if(window.loadUsdtBalance) window.loadUsdtBalance();
                    if(window.fetchMyAdsBackground) window.fetchMyAdsBackground();
                } else {
                    console.error(`Auto add U failed: ${res.message}`);
                }
            }
        }
    }, 20000); 
}

document.addEventListener('DOMContentLoaded', () => {
    if (!isOrdersTab) return;

    if(document.getElementById('addUsdtModal')) {
        addUsdtModal = new bootstrap.Modal(document.getElementById('addUsdtModal'), { backdrop: 'static' });
    }

    // --- NÚT TẮT TẤT CẢ QUẢNG CÁO ONLINE CHÈN ĐỘNG VÀO UI ---
    const timeSpan = document.getElementById('timeRefreshOnlineAds');
    if (timeSpan && !document.getElementById('btnTurnOffAllAds')) {
        const turnOffBtn = document.createElement('button');
        turnOffBtn.id = 'btnTurnOffAllAds';
        turnOffBtn.className = 'btn btn-sm btn-danger fw-bold me-2';
        turnOffBtn.innerHTML = '<i class="fas fa-power-off"></i> Tắt tất cả QC';
        timeSpan.parentNode.insertBefore(turnOffBtn, timeSpan);

        turnOffBtn.addEventListener('click', () => {
            const onlineAds = (window.myPersonalAds_OrdersTab || []).filter(ad => parseInt(ad.status) === 10);
            if (onlineAds.length === 0) {
                return showToast('Không có quảng cáo nào đang Online để tắt!', 'warning');
            }

            if (typeof window.showCustomConfirm === 'function') {
                window.showCustomConfirm(
                    "Xác nhận tắt QC",
                    `Bạn có chắc chắn muốn tắt <b>TẤT CẢ (${onlineAds.length})</b> quảng cáo đang Online không?`,
                    "TẮT TẤT CẢ",
                    "btn-danger",
                    async () => {
                        turnOffBtn.disabled = true;
                        turnOffBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Đang tắt...';
                        
                        const proxyConfig = { ip: document.getElementById('proxyIp') ? document.getElementById('proxyIp').value.trim() : "", port: document.getElementById('proxyPort') ? document.getElementById('proxyPort').value.trim() : "", user: document.getElementById('proxyUser') ? document.getElementById('proxyUser').value.trim() : "", pass: document.getElementById('proxyPass') ? document.getElementById('proxyPass').value.trim() : "" };
                        
                        let successCount = 0;
                        for (let ad of onlineAds) {
                            try {
                                const res = await fetch('/api/cancel_ad', {
                                    method: 'POST', headers: { 'Content-Type': 'application/json' },
                                    body: JSON.stringify({ group: currentGroup, account_index: selectedAccountIndex, proxy: proxyConfig, itemId: ad.id, item_id: ad.id, payload: { itemId: ad.id } })
                                });
                                const d = await res.json();
                                if(d.status === 'success') {
                                    successCount++;
                                    // Gỡ khỏi auto
                                    let currentSet = window.getAutoUpdateAds();
                                    currentSet.delete(ad.id.toString());
                                    window.setAutoUpdateAds(currentSet);
                                    
                                    let currentUSet = window.getAutoAddUsdtAds();
                                    currentUSet.delete(ad.id.toString());
                                    window.setAutoAddUsdtAds(currentUSet);
                                }
                            } catch(e) {}
                        }
                        
                        showToast(`Đã tắt thành công ${successCount}/${onlineAds.length} quảng cáo!`, 'success');
                        turnOffBtn.disabled = false;
                        turnOffBtn.innerHTML = '<i class="fas fa-power-off"></i> Tắt tất cả QC';
                        window.fetchMyAdsBackground();
                    }
                );
            } else {
                showToast('Hệ thống chưa tải xong, vui lòng thử lại!', 'warning');
            }
        });
    }

    if(document.getElementById('btnRefreshOnlineAds')) {
        document.getElementById('btnRefreshOnlineAds').addEventListener('click', (e) => {
            const btn = e.currentTarget;
            btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i>';
            window.fetchMyAdsBackground().finally(() => {
                btn.innerHTML = '<i class="fas fa-sync-alt"></i>';
            });
        });
    }

    // --- SỰ KIỆN GỌI NÚT BỔ SUNG USDT THỦ CÔNG MỞ MODAL ---
    document.getElementById('onlineAdsBodyOrdersTab')?.addEventListener('click', (e) => {
        const btn = e.target.closest('.btn-add-u-ext');
        if (!btn) return;
        
        const adId = btn.dataset.id;
        const ad = window.myPersonalAds_OrdersTab.find(a => a.id === adId);
        if (!ad) return showToast('Không tìm thấy QC', 'danger');
        
        currentAddingAd = ad;
        
        const fundAvailText = document.getElementById('balFundAvail') ? document.getElementById('balFundAvail').innerText.replace(/,/g, '') : "0";
        const fundAvail = parseFloat(fundAvailText) || 0;
        const currentQty = parseFloat(ad.lastQuantity || 0);
        
        let maxAddable = 0;
        if (ad.side === 1) { 
            maxAddable = fundAvail - currentQty;
        } else { 
            maxAddable = 2000 - currentQty;
        }

        if (maxAddable < 0) maxAddable = 0; 
        
        let displayMax = maxAddable - 0.01;
        if(displayMax < 0) displayMax = 0;
        
        if(document.getElementById('addU_adId')) document.getElementById('addU_adId').innerText = adId;
        if(document.getElementById('addU_fundAvail')) document.getElementById('addU_fundAvail').innerText = fundAvail.toLocaleString(undefined, {maximumFractionDigits: 2}) + ' USDT';
        if(document.getElementById('addU_currentQty')) document.getElementById('addU_currentQty').innerText = currentQty.toLocaleString(undefined, {maximumFractionDigits: 3}) + ' USDT';
        if(document.getElementById('addU_maxAddable')) document.getElementById('addU_maxAddable').innerText = displayMax.toLocaleString(undefined, {maximumFractionDigits: 2}) + ' USDT';
        
        const amountInput = document.getElementById('addU_amount');
        if(amountInput) {
            amountInput.value = '';
            amountInput.max = displayMax.toFixed(2);
        }
        
        if(addUsdtModal) addUsdtModal.show();
    });

    if(document.getElementById('btnMaxAddU')) {
        document.getElementById('btnMaxAddU').addEventListener('click', () => {
            if(!currentAddingAd) return;
            const fundAvailText = document.getElementById('balFundAvail') ? document.getElementById('balFundAvail').innerText.replace(/,/g, '') : "0";
            const fundAvail = parseFloat(fundAvailText) || 0;
            const currentQty = parseFloat(currentAddingAd.lastQuantity || 0);
            
            let maxAddable = 0;
            if (currentAddingAd.side === 1) { 
                maxAddable = fundAvail - currentQty;
            } else {
                maxAddable = 2000 - currentQty;
            }

            if (maxAddable < 0) maxAddable = 0;

            let safeMax = maxAddable - 0.01;
            if(safeMax < 0) safeMax = 0;

            document.getElementById('addU_amount').value = safeMax.toFixed(2);
        });
    }

    if(document.getElementById('btnConfirmAddU')) {
        document.getElementById('btnConfirmAddU').addEventListener('click', async () => {
            if(!currentAddingAd) return;
            const amountInput = document.getElementById('addU_amount');
            const addAmount = parseFloat(amountInput.value);
            if(isNaN(addAmount) || addAmount <= 0) return showToast('Vui lòng nhập số lượng hợp lệ!', 'warning');

            const fundAvailText = document.getElementById('balFundAvail') ? document.getElementById('balFundAvail').innerText.replace(/,/g, '') : "0";
            const fundAvail = parseFloat(fundAvailText) || 0;
            const currentQtyCheck = parseFloat(currentAddingAd.lastQuantity || 0);
            
            let maxAddableCheck = 0;
            if (currentAddingAd.side === 1) { 
                maxAddableCheck = fundAvail - currentQtyCheck;
            } else { 
                maxAddableCheck = 2000 - currentQtyCheck;
            }
            if(maxAddableCheck < 0) maxAddableCheck = 0;

            if(addAmount > maxAddableCheck) {
                return showToast(`Chỉ có thể bổ sung tối đa ${maxAddableCheck.toFixed(2)} USDT!`, 'danger');
            }

            const btn = document.getElementById('btnConfirmAddU');
            const originalHtml = btn.innerHTML;
            btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Đang xử lý...';
            btn.disabled = true;

            const res = await window.doAddUsdtToAd(currentAddingAd, addAmount);
            if(res.success) {
                showToast('Đã bổ sung USDT thành công!', 'success');
                if(addUsdtModal) addUsdtModal.hide();
                if(window.loadUsdtBalance) window.loadUsdtBalance();
                if(window.fetchMyAdsBackground) window.fetchMyAdsBackground();
            } else {
                showToast('Lỗi: ' + res.message, 'danger');
            }

            btn.innerHTML = originalHtml;
            btn.disabled = false;
        });
    }
});