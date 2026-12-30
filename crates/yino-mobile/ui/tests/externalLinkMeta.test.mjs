import test from 'node:test';
import assert from 'node:assert/strict';
import {
  describeExternalLink,
  describeQrPayload,
} from '@yino/ui-core/conversation/externalLinkMeta';

test('京东商品深链带可读标题时优先展示标题与商品编号，且不暴露原始链接', () => {
  const url =
    'openapp.jdmobile://virtual?params=%7B%22category%22%3A%22jump%22%2C%22des%22%3A%22m%22%2C%22skuId%22%3A%2210086481777078%22%7D';
  const view = describeExternalLink(url, '京东洁丽雅棉拖');
  assert.equal(view.appName, '京东');
  assert.equal(view.badgeText, '京');
  assert.equal(view.title, '京东洁丽雅棉拖');
  assert.equal(view.subtitle, '京东 · 商品编号 10086481777078');
  assert.equal(view.actionLabel, '打开京东');
  assert.equal('rawUrl' in view, false);
  assert.equal('displayUrl' in view, false);
  assert.equal('protocolLabel' in view, false);
  assert.equal(view.subtitle.includes('://'), false);
  assert.equal(view.subtitle.includes('%7B'), false);
});

test('无标题二维码深链按协议生成语义化标题与摘要，不暴露域名或协议', () => {
  const jd = describeExternalLink(
    'openapp.jdmobile://virtual?params=%7B%22category%22%3A%22jump%22%2C%22skuId%22%3A%22998877%22%7D',
  );
  assert.equal(jd.title, '查看京东商品');
  assert.equal(jd.subtitle, '京东 · 商品编号 998877');

  const jdSearch = describeExternalLink(
    'openapp.jdmobile://virtual?params=%7B%22keyword%22%3A%22%E6%A3%89%E6%8B%96%22%7D',
  );
  assert.equal(jdSearch.title, '在京东搜索');
  assert.equal(jdSearch.subtitle, '京东 · 搜索「棉拖」');

  const taobao = describeExternalLink('taobao://item.taobao.com/item.htm?id=969339199043');
  assert.equal(taobao.appName, '淘宝');
  assert.equal(taobao.title, '查看淘宝商品');
  assert.equal(taobao.subtitle, '淘宝 · 商品编号 969339199043');
  assert.equal(taobao.actionLabel, '打开淘宝');

  const tmall = describeExternalLink('tmall://tmallclient/?action=item&itemId=5566');
  assert.equal(tmall.appName, '天猫');
  assert.equal(tmall.subtitle, '天猫 · 商品编号 5566');

  const tbopen = describeExternalLink(
    'tbopen://m.taobao.com/tbopen/index.html?h5Url=https%3A%2F%2Fitem.taobao.com%2Fitem.htm',
  );
  assert.equal(tbopen.appName, '淘宝');
  assert.equal(tbopen.title, '前往淘宝');
  assert.equal(tbopen.subtitle, null);

  const pdd = describeExternalLink('pinduoduo://com.xunmeng.pinduoduo/goods?goods_id=123456');
  assert.equal(pdd.appName, '拼多多');
  assert.equal(pdd.subtitle, '拼多多 · 商品编号 123456');
});

test('社交、支付与系统协议展示友好名称、邮箱与号码，不暴露协议串', () => {
  const weixin = describeExternalLink('weixin://dl/business/?t=abc');
  assert.equal(weixin.title, '前往微信');
  assert.equal(weixin.subtitle, null);
  assert.equal(weixin.actionLabel, '打开微信');

  const alipay = describeExternalLink('alipays://platformapi/startapp?appId=10000007', '去支付宝扫码');
  assert.equal(alipay.title, '去支付宝扫码');
  assert.equal(alipay.subtitle, '支付宝');
  assert.equal(alipay.actionLabel, '打开支付宝');

  const dingtalk = describeExternalLink('dingtalk://dingtalkclient/page/link');
  assert.equal(dingtalk.actionLabel, '打开钉钉');
  assert.equal(dingtalk.subtitle, null);

  const qq = describeExternalLink('qq://connect/share');
  assert.equal(qq.badgeText, 'Q');
  assert.equal(qq.actionLabel, '打开 QQ');

  const mail = describeExternalLink('mailto:someone@example.com?subject=%E5%90%88%E4%BD%9C%E6%B4%BD%E8%B0%88');
  assert.equal(mail.kind, 'mail');
  assert.equal(mail.title, '发送邮件');
  assert.equal(mail.subtitle, 'someone@example.com · 合作洽谈');
  assert.equal(mail.actionLabel, '写邮件');

  const tel = describeExternalLink('tel:+86%2013800138000');
  assert.equal(tel.kind, 'tel');
  assert.equal(tel.badgeText, null);
  assert.equal(tel.subtitle, '+86 13800138000');
  assert.equal(tel.actionLabel, '拨打电话');
});

test('忽略裸 URL 标题、剥离欺骗性控制字符并安全兜底异常编码', () => {
  const url = 'openapp.jdmobile://virtual?params=%7B%22skuId%22%3A%2242%22%7D';
  const withUrlLabel = describeExternalLink(url, url);
  assert.equal(withUrlLabel.title, '查看京东商品');

  const bidi = describeExternalLink(url, '京东\u202e伪装\n棉拖');
  assert.equal(bidi.title, '京东伪装棉拖');

  const broken = describeExternalLink('openapp.jdmobile://virtual?params=%E0%A4%A');
  assert.equal(broken.title, '前往京东');
  assert.equal(broken.subtitle, null);

  const doubleEncoded = describeExternalLink(
    'openapp.jdmobile://virtual?params=%257B%2522skuId%2522%253A%25228899%2522%257D',
  );
  assert.equal(doubleEncoded.subtitle, '京东 · 商品编号 8899');
});

test('标题与应用名或目标值相同时不重复渲染副标题', () => {
  const jd = describeExternalLink('openapp.jdmobile://virtual', '京东');
  assert.equal(jd.title, '京东');
  assert.equal(jd.subtitle, null);

  const tel = describeExternalLink('tel:13800138000', '13800138000');
  assert.equal(tel.title, '13800138000');
  assert.equal(tel.subtitle, null);
});

test('二维码菜单识别可打开深链与网页时仅展示可读摘要，不暴露原始链接', () => {
  const jd = describeQrPayload(
    'openapp.jdmobile://virtual?params=%7B%22skuId%22%3A%2210086481777078%22%7D',
  );
  assert.equal(jd?.kind, 'openable');
  assert.equal(jd?.link.badgeText, '京');
  assert.equal(jd?.summary, '查看京东商品 · 商品编号 10086481777078');
  assert.equal(jd?.summary.includes('://'), false);
  assert.equal(jd?.summary.includes('%7B'), false);

  const web = describeQrPayload('https://item.jd.com/10086481777078.html?utm_source=abc');
  assert.equal(web?.kind, 'openable');
  assert.equal(web?.link.kind, 'web');
  assert.equal(web?.link.title, '打开网页');
  assert.equal(web?.summary, '使用系统浏览器打开');
  assert.equal(web?.summary.includes('item.jd.com'), false);

  const mail = describeQrPayload('mailto:someone@example.com?subject=%E5%90%88%E4%BD%9C');
  assert.equal(mail?.kind, 'openable');
  assert.equal(mail?.summary, '发送邮件 · someone@example.com · 合作');

  const tbopen = describeQrPayload(
    'tbopen://m.taobao.com/tbopen/index.html?h5Url=https%3A%2F%2Fitem.taobao.com%2Fitem.htm',
  );
  assert.equal(tbopen?.kind, 'openable');
  assert.equal(tbopen?.summary, '前往淘宝');
});

test('二维码菜单拦截受限协议与 Wi-Fi 配置原文，清洗纯文本控制字符', () => {
  for (const blocked of [
    'yino://pair/secret-token-123',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'unknownapp://open?token=xyz',
  ]) {
    const view = describeQrPayload(blocked);
    assert.equal(view?.kind, 'restricted', blocked);
    assert.equal(view?.summary.includes('secret'), false);
    assert.equal(view?.summary.includes('://'), false);
    assert.equal(view?.summary.includes('passwd'), false);
  }

  const wifi = describeQrPayload('WIFI:T:WPA;S:HomeNet;P:supersecret;;');
  assert.equal(wifi?.kind, 'restricted');
  assert.equal(wifi?.title, '识别到 Wi-Fi 二维码');
  assert.equal(wifi?.summary.includes('supersecret'), false);

  const text = describeQrPayload('取件码 A-1024\u202e伪造\n备注');
  assert.equal(text?.kind, 'text');
  assert.equal(text?.title, '识别到文本二维码');
  assert.equal(text?.summary, '取件码 A-1024伪造备注');

  assert.equal(describeQrPayload('   \u202e\n  '), null);
});
