from flask import Flask, render_template, jsonify, request
import requests
import re
import time
import hmac
import hashlib
import json
import os
import uuid
from urllib3.filepost import encode_multipart_formdata

app = Flask(__name__)

GAS_URL = "https://script.google.com/macros/s/AKfycbyRLX8M-oGF87ENDsk2iTJTg3NGOkM0TtfdDeMzU01t3n9tZUXddcrnbt-35YSiZh61hA/exec"
CONFIG_FILE = "config.json"
ACCOUNTS_CACHE_FILE = "accounts_cache.json"

if os.path.exists(ACCOUNTS_CACHE_FILE):
    try:
        with open(ACCOUNTS_CACHE_FILE, 'r', encoding='utf-8') as f:
            accounts_cache = json.load(f)
    except: pass
else: accounts_cache = {}

def mask_key(key):
    if not key: return ""
    key = str(key).strip()
    if len(key) <= 10: return "***"
    return f"{key[:5]}...{key[-5:]}"

def get_proxies(proxy_config):
    proxies = None
    if proxy_config and proxy_config.get('ip') and proxy_config.get('port'):
        ip = proxy_config['ip']
        port = proxy_config['port']
        user = proxy_config.get('user', '')
        pwd = proxy_config.get('pass', '')
        if user and pwd:
            proxy_url = f"http://{user}:{pwd}@{ip}:{port}"
        else:
            proxy_url = f"http://{ip}:{port}"
        proxies = {"http": proxy_url, "https": proxy_url}
    return proxies

# --- API BYBIT ---
def bybit_request(endpoint, api_key, api_secret, payload, proxy_config=None):
    url = f"https://api.bybit.com{endpoint}"
    timestamp = str(int(time.time() * 1000))
    recv_window = "5000"
    
    # Sửa json.dumps để loại bỏ khoảng trắng dư thừa
    payload_str = json.dumps(payload, separators=(',', ':'))
    
    param_str = timestamp + api_key + recv_window + payload_str
    signature = hmac.new(bytes(api_secret, "utf-8"), param_str.encode("utf-8"), hashlib.sha256).hexdigest()
    
    headers = { 
        "X-BAPI-API-KEY": api_key, 
        "X-BAPI-TIMESTAMP": timestamp, 
        "X-BAPI-SIGN": signature, 
        "X-BAPI-RECV-WINDOW": recv_window, 
        "Content-Type": "application/json" 
    }
    
    response = requests.post(url, headers=headers, data=payload_str, proxies=get_proxies(proxy_config), timeout=15)
    return response.json()

@app.route('/')
@app.route('/market')
@app.route('/ads')
@app.route('/orders')
def index():
    config_data = {}
    if os.path.exists(CONFIG_FILE):
        try:
            with open(CONFIG_FILE, 'r', encoding='utf-8') as f: config_data = json.load(f)
        except: pass
    return render_template('index.html', server_config=config_data)

@app.route('/api/config', methods=['POST'])
def handle_config():
    with open(CONFIG_FILE, 'w', encoding='utf-8') as f: json.dump(request.json, f)
    return jsonify({"status": "success"})

@app.route('/api/groups')
def get_groups():
    try:
        data = requests.get(f"{GAS_URL}?action=list_sheets").json()
        if data.get("status") == "success":
            valid_sheets = [s['name'] for s in data.get("sheets", []) if re.match(r'^bb\d+$', s['name'])]
            return jsonify({"status": "success", "groups": valid_sheets})
        return jsonify({"status": "error", "message": "Không thể lấy danh sách"})
    except Exception as e: return jsonify({"status": "error", "message": str(e)})

@app.route('/api/accounts/<group_name>')
def get_accounts(group_name):
    try:
        accounts = requests.get(f"{GAS_URL}?sheet={group_name}").json().get("data", [])
        accounts_cache[group_name] = accounts
        with open(ACCOUNTS_CACHE_FILE, 'w', encoding='utf-8') as f: json.dump(accounts_cache, f)
        processed = [{"name": acc.get("name", ""), "api3_masked": mask_key(acc.get("api3", "")), "secret3_masked": mask_key(acc.get("secret3", ""))} for acc in accounts if acc.get("name")]
        return jsonify({"status": "success", "accounts": processed})
    except Exception as e: return jsonify({"status": "error", "message": str(e)})

def validate_account(req_data):
    g, idx = req_data.get('group'), int(req_data.get('account_index', -1))
    if g not in accounts_cache or idx < 0 or idx >= len(accounts_cache[g]): return None
    return accounts_cache[g][idx]

@app.route('/api/market', methods=['POST'])
def api_market():
    acc = validate_account(request.json)
    if not acc: return jsonify({"status": "error", "message": "Tài khoản không hợp lệ."})
    try:
        res = bybit_request("/v5/p2p/item/online", acc["api3"].strip(), acc["secret3"].strip(), {"tokenId": "USDT", "currencyId": "KZT", "side": str(request.json.get('side', "1")), "size": "300"}, request.json.get('proxy'))
        if res.get("retCode", res.get("ret_code")) == 0: return jsonify({"status": "success", "data": res.get("result", {}).get("items", [])})
        return jsonify({"status": "error", "message": res.get("retMsg", "Lỗi Bybit API")})
    except Exception as e: return jsonify({"status": "error", "message": str(e)})

@app.route('/api/post_ad', methods=['POST'])
def api_post_ad():
    acc = validate_account(request.json)
    if not acc: return jsonify({"status": "error", "message": "Tài khoản không hợp lệ."})
    try:
        res = bybit_request("/v5/p2p/item/create", acc["api3"].strip(), acc["secret3"].strip(), request.json.get('payload', {}), request.json.get('proxy'))
        if res.get("retCode", res.get("ret_code")) == 0: return jsonify({"status": "success", "data": res.get("result", {})})
        return jsonify({"status": "error", "message": res.get("retMsg", "Lỗi Bybit API"), "raw": res})
    except Exception as e: return jsonify({"status": "error", "message": str(e)})

@app.route('/api/payments', methods=['POST'])
def api_payments():
    acc = validate_account(request.json)
    if not acc: return jsonify({"status": "error", "message": "Tài khoản không hợp lệ."})
    try:
        res = bybit_request("/v5/p2p/user/payment/list", acc["api3"].strip(), acc["secret3"].strip(), {}, request.json.get('proxy'))
        if res.get("retCode", res.get("ret_code")) == 0: return jsonify({"status": "success", "data": res.get("result", [])})
        return jsonify({"status": "error", "message": res.get("retMsg", "Lỗi Bybit API")})
    except Exception as e: return jsonify({"status": "error", "message": str(e)})

@app.route('/api/my_ads', methods=['POST'])
def api_my_ads():
    acc = validate_account(request.json)
    if not acc: return jsonify({"status": "error", "message": "Tài khoản không hợp lệ."})
    try:
        res = bybit_request("/v5/p2p/item/personal/list", acc["api3"].strip(), acc["secret3"].strip(), request.json.get('payload', {}), request.json.get('proxy'))
        if res.get("retCode", res.get("ret_code")) == 0: return jsonify({"status": "success", "data": res.get("result", {})})
        return jsonify({"status": "error", "message": res.get("retMsg", "Lỗi Bybit API")})
    except Exception as e: return jsonify({"status": "error", "message": str(e)})

@app.route('/api/cancel_ad', methods=['POST'])
def api_cancel_ad():
    acc = validate_account(request.json)
    item_id = request.json.get('itemId', '')
    if not acc or not item_id: return jsonify({"status": "error", "message": "Tham số không hợp lệ."})
    try:
        res = bybit_request("/v5/p2p/item/cancel", acc["api3"].strip(), acc["secret3"].strip(), {"itemId": item_id}, request.json.get('proxy'))
        if res.get("retCode", res.get("ret_code")) == 0: return jsonify({"status": "success"})
        return jsonify({"status": "error", "message": res.get("retMsg", "Lỗi Bybit API")})
    except Exception as e: return jsonify({"status": "error", "message": str(e)})

@app.route('/api/ad_info', methods=['POST'])
def api_ad_info():
    acc = validate_account(request.json)
    item_id = request.json.get('itemId', '')
    if not acc or not item_id: return jsonify({"status": "error", "message": "Tham số không hợp lệ."})
    try:
        res = bybit_request("/v5/p2p/item/info", acc["api3"].strip(), acc["secret3"].strip(), {"itemId": item_id}, request.json.get('proxy'))
        if res.get("retCode", res.get("ret_code")) == 0: return jsonify({"status": "success", "data": res.get("result", {})})
        return jsonify({"status": "error", "message": res.get("retMsg", "Lỗi Bybit API")})
    except Exception as e: return jsonify({"status": "error", "message": str(e)})

@app.route('/api/relist_ad', methods=['POST'])
def api_relist_ad():
    acc = validate_account(request.json)
    payload = request.json.get('payload', {})
    if not acc or not payload: return jsonify({"status": "error", "message": "Tham số không hợp lệ."})
    try:
        res = bybit_request("/v5/p2p/item/update", acc["api3"].strip(), acc["secret3"].strip(), payload, request.json.get('proxy'))
        if str(res.get("retCode", res.get("ret_code", ""))) == "0": 
            return jsonify({"status": "success"})
        
        error_msg = res.get("retMsg") or res.get("ret_msg") or "Không có message"
        error_code = res.get("retCode") or res.get("ret_code") or "N/A"
        
        return jsonify({
            "status": "error", 
            "message": f"{error_msg} (Code: {error_code})",
            "raw": res
        })
    except Exception as e: 
        return jsonify({"status": "error", "message": f"Lỗi hệ thống: {str(e)}"})

@app.route('/api/pending_orders', methods=['POST'])
def api_pending_orders():
    acc = validate_account(request.json)
    if not acc: return jsonify({"status": "error", "message": "Tài khoản không hợp lệ."})
    try:
        res = bybit_request("/v5/p2p/order/pending/simplifyList", acc["api3"].strip(), acc["secret3"].strip(), request.json.get('payload', {}), request.json.get('proxy'))
        if str(res.get("retCode", res.get("ret_code", ""))) == "0": return jsonify({"status": "success", "data": res.get("result", {})})
        return jsonify({"status": "error", "message": res.get("retMsg", "Lỗi Bybit API")})
    except Exception as e: return jsonify({"status": "error", "message": str(e)})

@app.route('/api/all_orders', methods=['POST'])
def api_all_orders():
    acc = validate_account(request.json)
    if not acc: return jsonify({"status": "error", "message": "Tài khoản không hợp lệ."})
    try:
        res = bybit_request("/v5/p2p/order/simplifyList", acc["api3"].strip(), acc["secret3"].strip(), request.json.get('payload', {}), request.json.get('proxy'))
        if str(res.get("retCode", res.get("ret_code", ""))) == "0": return jsonify({"status": "success", "data": res.get("result", {})})
        return jsonify({"status": "error", "message": res.get("retMsg", "Lỗi Bybit API")})
    except Exception as e: return jsonify({"status": "error", "message": str(e)})

@app.route('/api/order_info', methods=['POST'])
def api_order_info():
    acc = validate_account(request.json)
    if not acc: return jsonify({"status": "error", "message": "Tài khoản không hợp lệ."})
    try:
        res = bybit_request("/v5/p2p/order/info", acc["api3"].strip(), acc["secret3"].strip(), request.json.get('payload', {}), request.json.get('proxy'))
        if str(res.get("retCode", res.get("ret_code", ""))) == "0": 
            return jsonify({"status": "success", "data": res.get("result", {})})
        return jsonify({"status": "error", "message": res.get("retMsg", "Lỗi Bybit API")})
    except Exception as e: 
        return jsonify({"status": "error", "message": str(e)})

@app.route('/api/counterparty_info', methods=['POST'])
def api_counterparty_info():
    acc = validate_account(request.json)
    if not acc: 
        return jsonify({"status": "error", "message": "Tài khoản không hợp lệ."})
    try:
        payload = request.json.get('payload', {})
        if not payload.get('originalUid') or not payload.get('orderId'):
            return jsonify({"status": "error", "message": "Thiếu originalUid hoặc orderId."})

        res = bybit_request("/v5/p2p/user/order/personal/info", acc["api3"].strip(), acc["secret3"].strip(), payload, request.json.get('proxy'))
        
        if str(res.get("retCode", res.get("ret_code", ""))) == "0": 
            return jsonify({"status": "success", "data": res.get("result", {})})
            
        error_msg = res.get("retMsg") or res.get("ret_msg") or "Lỗi Bybit API"
        return jsonify({"status": "error", "message": error_msg})
    except Exception as e: 
        return jsonify({"status": "error", "message": str(e)})

@app.route('/api/chat_messages', methods=['POST'])
def api_chat_messages():
    acc = validate_account(request.json)
    if not acc: return jsonify({"status": "error", "message": "Tài khoản không hợp lệ."})
    try:
        res = bybit_request("/v5/p2p/order/message/listpage", acc["api3"].strip(), acc["secret3"].strip(), request.json.get('payload', {}), request.json.get('proxy'))
        if str(res.get("retCode", res.get("ret_code", ""))) == "0": 
            return jsonify({"status": "success", "data": res.get("result", {}).get("result", [])})
        return jsonify({"status": "error", "message": res.get("retMsg", "Lỗi Bybit API")})
    except Exception as e: return jsonify({"status": "error", "message": str(e)})

@app.route('/api/send_chat_message', methods=['POST'])
def api_send_chat_message():
    acc = validate_account(request.json)
    if not acc: return jsonify({"status": "error", "message": "Tài khoản không hợp lệ."})
    try:
        payload = request.json.get('payload', {})
        if "msgUuid" not in payload:
            payload["msgUuid"] = uuid.uuid4().hex
            
        res = bybit_request("/v5/p2p/order/message/send", acc["api3"].strip(), acc["secret3"].strip(), payload, request.json.get('proxy'))
        if str(res.get("retCode", res.get("ret_code", ""))) == "0": 
            return jsonify({"status": "success"})
        return jsonify({"status": "error", "message": res.get("retMsg", "Lỗi Bybit API")})
    except Exception as e: return jsonify({"status": "error", "message": str(e)})

@app.route('/api/upload_chat_file', methods=['POST'])
def api_upload_chat_file():
    if 'file' not in request.files:
        return jsonify({"status": "error", "message": "Không tìm thấy file"})
    
    acc = validate_account(request.form)
    if not acc: return jsonify({"status": "error", "message": "Tài khoản không hợp lệ."})

    try:
        api_key = acc["api3"].strip()
        api_secret = acc["secret3"].strip()
        timestamp = str(int(time.time() * 1000))
        recv_window = "5000"
        
        file = request.files['file']
        file_bytes = file.read()
        
        fields = {
            'upload_file': (file.filename, file_bytes, file.mimetype)
        }
        body, content_type = encode_multipart_formdata(fields)
        
        param_str_bytes = timestamp.encode('utf-8') + api_key.encode('utf-8') + recv_window.encode('utf-8') + body
        signature = hmac.new(api_secret.encode('utf-8'), param_str_bytes, hashlib.sha256).hexdigest()
        
        headers = {
            'X-BAPI-API-KEY': api_key,
            'X-BAPI-SIGN': signature,
            'X-BAPI-TIMESTAMP': timestamp,
            'X-BAPI-RECV-WINDOW': recv_window,
            'Content-Type': content_type
        }
        
        proxy_ip = request.form.get('proxy_ip')
        proxy_port = request.form.get('proxy_port')
        proxy_user = request.form.get('proxy_user')
        proxy_pass = request.form.get('proxy_pass')
        
        proxies = None
        if proxy_ip and proxy_port:
            proxy_url = f"http://{proxy_user}:{proxy_pass}@{proxy_ip}:{proxy_port}" if proxy_user else f"http://{proxy_ip}:{proxy_port}"
            proxies = {"http": proxy_url, "https": proxy_url}

        res = requests.post("https://api.bybit.com/v5/p2p/oss/upload_file", headers=headers, data=body, proxies=proxies, timeout=30)
        data = res.json()
        
        if str(data.get("retCode", data.get("ret_code", ""))) == "0":
            return jsonify({"status": "success", "data": data.get("result", {})})
            
        err_msg = data.get("retMsg", "Lỗi Bybit API")
        return jsonify({"status": "error", "message": err_msg, "raw": data})
    except Exception as e:
        return jsonify({"status": "error", "message": str(e)})

@app.route('/api/usdt_balance', methods=['POST'])
def api_usdt_balance():
    acc = validate_account(request.json)
    if not acc: return jsonify({"status": "error", "message": "Tài khoản không hợp lệ."})
    try:
        api_key = acc["api3"].strip()
        api_secret = acc["secret3"].strip()
        
        proxy_ip = request.json.get('proxy', {}).get('ip')
        proxy_port = request.json.get('proxy', {}).get('port')
        proxy_user = request.json.get('proxy', {}).get('user')
        proxy_pass = request.json.get('proxy', {}).get('pass')
        
        proxies = None
        if proxy_ip and proxy_port:
            proxy_url = f"http://{proxy_user}:{proxy_pass}@{proxy_ip}:{proxy_port}" if proxy_user else f"http://{proxy_ip}:{proxy_port}"
            proxies = {"http": proxy_url, "https": proxy_url}

        results = {}
        for acc_type in ["FUND", "UNIFIED", "EARN"]:
            timestamp = str(int(time.time() * 1000))
            recv_window = "5000"
            param_str = f"accountType={acc_type}&coin=USDT"
            sign_str = timestamp + api_key + recv_window + param_str
            signature = hmac.new(bytes(api_secret, "utf-8"), sign_str.encode("utf-8"), hashlib.sha256).hexdigest()
            
            headers = {
                'X-BAPI-API-KEY': api_key,
                'X-BAPI-SIGN': signature,
                'X-BAPI-TIMESTAMP': timestamp,
                'X-BAPI-RECV-WINDOW': recv_window
            }
            
            res = requests.get(f"https://api.bybit.com/v5/asset/transfer/query-account-coins-balance?{param_str}", headers=headers, proxies=proxies, timeout=15)
            data = res.json()
            results[acc_type] = data

        return jsonify({"status": "success", "data": results})
    except Exception as e:
        return jsonify({"status": "error", "message": str(e)})

@app.route('/api/translate', methods=['POST'])
def api_translate():
    try:
        text = request.json.get('text', '')
        target_lang = request.json.get('target_lang', 'vi') # 'vi' hoặc 'ru'
        
        # Đọc key từ config.json
        config_data = {}
        if os.path.exists(CONFIG_FILE):
            with open(CONFIG_FILE, 'r', encoding='utf-8') as f:
                config_data = json.load(f)
                
        openai_key = config_data.get('openai_key', '').strip()
        if not openai_key:
            return jsonify({"status": "error", "message": "Chưa cấu hình OpenAI API Key"})

        # Gọi OpenAI API
        headers = {
            "Content-Type": "application/json",
            "Authorization": f"Bearer {openai_key}"
        }
        
        # --- ĐÃ SỬA LẠI PROMPT VÀ YÊU CẦU DỊCH SÁT NGHĨA ---
        system_prompt = "You are a highly accurate translator. Translate the user's text directly into Vietnamese. Maintain the exact original meaning, intent, and length. Use standard, polite language but DO NOT add unnecessary pleasantries, explanations, or change the core message."
        
        if target_lang == 'ru':
            system_prompt = "You are a highly accurate translator. Translate the user's text directly into Russian. Maintain the exact original meaning, intent, and length. Use standard, polite language but DO NOT add unnecessary pleasantries, explanations, or change the core message."

        payload = {
            "model": "gpt-4o-mini",
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": text}
            ],
            "temperature": 0.1 # Hạ xuống 0.1 để AI dịch như một cái máy dịch thuật, không tự ý sáng tạo hay thêm bớt
        }

        res = requests.post("https://api.openai.com/v1/chat/completions", headers=headers, json=payload, timeout=15)
        data = res.json()
        
        if 'choices' in data and len(data['choices']) > 0:
            translated_text = data['choices'][0]['message']['content'].strip()
            return jsonify({"status": "success", "data": translated_text})
        else:
            return jsonify({"status": "error", "message": "Lỗi từ OpenAI: " + str(data)})
            
    except Exception as e:
        return jsonify({"status": "error", "message": str(e)})
            
    except Exception as e:
        return jsonify({"status": "error", "message": str(e)})

@app.route('/api/chat_templates', methods=['GET', 'POST', 'DELETE'])
def api_chat_templates():
    try:
        TEMPLATES_FILE = 'chat_templates.json' # Lưu ra file riêng biệt để không bị đè
        templates = [
            "Xin chào, tôi đang online. Bạn gửi tiền nhé!",
            "Tôi đã nhận được tiền, đang nhả coin.",
            "Vui lòng thanh toán nhanh giúp tôi nhé."
        ]

        if os.path.exists(TEMPLATES_FILE):
            with open(TEMPLATES_FILE, 'r', encoding='utf-8') as f:
                templates = json.load(f)

        if request.method == 'GET':
            return jsonify({"status": "success", "data": templates})
            
        elif request.method == 'POST':
            new_text = request.json.get('text', '').strip()
            if new_text and new_text not in templates:
                templates.append(new_text)
                with open(TEMPLATES_FILE, 'w', encoding='utf-8') as f:
                    json.dump(templates, f, indent=4, ensure_ascii=False)
            return jsonify({"status": "success", "data": templates})
            
        elif request.method == 'DELETE':
            del_text = request.json.get('text', '').strip()
            if del_text in templates:
                templates.remove(del_text)
                with open(TEMPLATES_FILE, 'w', encoding='utf-8') as f:
                    json.dump(templates, f, indent=4, ensure_ascii=False)
            return jsonify({"status": "success", "data": templates})

    except Exception as e:
        return jsonify({"status": "error", "message": str(e)})

@app.route('/api/update_ad', methods=['POST'])
def api_update_ad():
    acc = validate_account(request.json)
    payload = request.json.get('payload', {})
    if not acc or not payload: 
        return jsonify({"status": "error", "message": "Tham số không hợp lệ."})
    try:
        # Gọi đúng hàm bybit_request của app
        res = bybit_request("/v5/p2p/item/update", acc["api3"].strip(), acc["secret3"].strip(), payload, request.json.get('proxy'))
        
        if str(res.get("retCode", res.get("ret_code", ""))) == "0": 
            return jsonify({"status": "success", "data": res.get("result", {})})
        
        error_msg = res.get("retMsg") or res.get("ret_msg") or "Lỗi không xác định"
        error_code = res.get("retCode") or res.get("ret_code") or "N/A"
        
        return jsonify({
            "status": "error", 
            "message": f"{error_msg} (Code: {error_code})"
        })
    except Exception as e:
        return jsonify({"status": "error", "message": str(e)})

@app.route('/api/mark_paid', methods=['POST'])
def api_mark_paid():
    acc = validate_account(request.json)
    if not acc: 
        return jsonify({"status": "error", "message": "Tài khoản không hợp lệ."})
    try:
        payload = request.json.get('payload', {})
        if not payload.get('orderId') or not payload.get('paymentType') or not payload.get('paymentId'):
            return jsonify({"status": "error", "message": "Thiếu tham số đơn hàng hoặc phương thức thanh toán."})

        req_payload = {
            "orderId": str(payload.get('orderId')),
            "paymentType": str(payload.get('paymentType')),
            "paymentId": str(payload.get('paymentId'))
        }
        
        res = bybit_request("/v5/p2p/order/pay", acc["api3"].strip(), acc["secret3"].strip(), req_payload, request.json.get('proxy'))
        
        if str(res.get("retCode", res.get("ret_code", ""))) == "0": 
            return jsonify({"status": "success", "data": res.get("result", {})})
        
        error_msg = res.get("retMsg") or res.get("ret_msg") or "Lỗi Bybit API"
        return jsonify({"status": "error", "message": error_msg})
    except Exception as e: 
        return jsonify({"status": "error", "message": str(e)})

@app.route('/api/release_assets', methods=['POST'])
def api_release_assets():
    acc = validate_account(request.json)
    if not acc: 
        return jsonify({"status": "error", "message": "Tài khoản không hợp lệ."})
    try:
        payload = request.json.get('payload', {})
        if not payload.get('orderId'):
            return jsonify({"status": "error", "message": "Thiếu ID đơn hàng."})

        req_payload = {
            "orderId": str(payload.get('orderId'))
        }
        
        res = bybit_request("/v5/p2p/order/finish", acc["api3"].strip(), acc["secret3"].strip(), req_payload, request.json.get('proxy'))
        
        if str(res.get("retCode", res.get("ret_code", ""))) == "0": 
            return jsonify({"status": "success", "data": res.get("result", {})})
            
        error_msg = res.get("retMsg") or res.get("ret_msg") or "Lỗi Bybit API"
        return jsonify({"status": "error", "message": error_msg})
    except Exception as e: 
        return jsonify({"status": "error", "message": str(e)})

if __name__ == '__main__':
    app.run(host='0.0.0.0', port=5006)