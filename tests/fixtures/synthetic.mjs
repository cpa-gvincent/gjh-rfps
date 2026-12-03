// tests/fixtures/synthetic.mjs — SYNTHETIC test data only. Every organisation, person, number and address below is fictional
// (".test"/"example" domains, 9xxxxx DR numbers, "Sample"/"Example" agencies). Real email bodies and live pipeline data must never
// be committed (see AGENTS.md). Message shape mirrors the n8n Gmail node: {id, threadId, subject, from, to, date, text, html, url}.
const msg = (id, from, subject, text, extra = {}) => ({ id, threadId: id, subject, from, to: ['ops@gjh-inc.test'], date: 'Mon, 30 Nov 2026 15:00:00 +0000', text, html: '', url: 'https://mail.google.com/mail/u/0/#all/' + id, ...extra });

// ---- one synthetic alert per portal parser: [message, expected first UniqueID] ----
export const PORTAL = {
  wvoasis: [msg('syn-wv', 'notifications@wvoasis.gov', 'ADVMAIL: SOLICITATION <ARFQ 0999 SAMPLE0000000001,Amendment 1> HAS BEEN PUBLISHED',
    'Sample Vendor:\n\nThis message is to notify you that an amendment # 1 to the following solicitation has been published.\n\nSolicitation: ARFQ 0999 SAMPLE0000000001,Amendment 1\nDescription: Addendum 1 Sample identity SaaS software licenses\nClick here to view the solicitation: https://prd311.wvoasis.gov/PRDVSS1X1ERP/Advantage4?DocumentID=SAMPLE0000000001\nThe following commodities are included in this solicitation\n43233200 Security and protection software\n'),
    'WVOASIS-ARFQ-0999-SAMPLE0000000001'],
  commbuys: [msg('syn-cb', 'notifications@mail.commbuys.com', 'Bid Notification - Bid # BD-27-9999-SMPL-SMPL01-000001, Sample Collaboration Software Licenses',
    'Please be advised that the Executive Office of Sample Services has posted a new Bid Solicitation:\nBID SOLICITATION NUMBER: BD-27-9999-SMPL-SMPL01-000001\nBID SOLICITATION DESCRIPTION: Sample Collaboration Software Licenses\nBID SOLICITATION OPENING DATE: 01/15/2027 04:00:00 PM\nENTERED DATE: 11/25/2026 02:49:09 PM\n'),
    'COMMBUYS-BD-27-9999-SMPL-SMPL01-000001'],
  planetbids: [msg('syn-pb', 'City of Sampleville Opportunity Alerts <customercare@planetbids.com>', 'Opportunity Alert: Cloud Phone System Subscription (RFP-27-001)',
    'A new opportunity is available. Title: Cloud Phone System Subscription Posted: 11/20/2026 Submission Due Date: 12/30/2026 02:00 PM Please visit https://vendors.planetbids.com/portal/99999/bo/bo-detail/123456 for details. 511210 - Software Publishers This is an automated message.'),
    'PB-99999-123456'],
  opengov: [msg('syn-og', 'procurement-notifications@opengov.com', 'New Opportunity Issued by Sample County: Contact Center Software Licenses',
    'Sample County has issued a new opportunity.\nView Opportunity: https://procurement.opengov.com/portal/samplecounty/projects/1\n'), null],
  eva: [msg('syn-eva', 'NoReturn@cgieva.com', 'eVA Leads Summary', '',
    { html: '<p>Recent activity</p><a href="https://mvendor.cgieva.com/Vendor/public/IVDetails.jsp?rfp_id_lot=900111&amp;rfp_id_round=0">Sample software subscription renewal</a> New RFQ 900111-1<hr>' }), 'EVA-900111'],
  mfmp: [msg('syn-mfmp', 'MFMP.NoReply@dms.myflorida.com', 'Advertisement Posted - RFI-90001',
    'Title: Sample Video Conferencing Licenses\nOrganization: Department of Sample Services\nOpen Date: 11/30/2026\nClose Date: 12/21/2026\nCommodity Code: 43230000\nAgency Advertisement Number: DSS-RFI-90001\nAdvertisement Type: Request for Information\n'),
    'MFMP-RFI-90001'],
  bonfire: [msg('syn-bf', 'Bonfire No-Reply <No-Reply@gobonfire.com>', 'New Public Notices for 01-RFQ-27 - Sample Aquatic Center',
    '[City of Sample Bay Bonfire Email]\n\nYou have 1 new message\nReminder of deadline for submissions.\nView the opportunity: https://samplebay.bonfirehub.com/opportunities/900222#messages\n'),
    'BONFIRE-samplebay-900222'],
  webs: [msg('syn-webs', 'webscustomerservice@des.wa.gov', 'WEBS Bid Notification',
    'Title: Sample Licensing Renewal Description: Renewal of sample software licenses Customer Reference Number: RFI-SMPL27-01 Close Date: 12/18/2026 Posting Organization: Sample Department of Health Questions\n'),
    'WEBS-RFI-SMPL27-01'],
  wisconsin: [msg('syn-wi', 'STARdonotreply@wisconsin.gov', 'State of Wisconsin Solicitation S-9001, Event 90001',
    'Hello, The State of Wisconsin has posted a Request for Bid, S-9001 Sample Case Management Software. Thank you.'), 'WI-EVENT-90001'],
  ctsource: [msg('syn-ct', 'CTsource <CTsource@proactis.com>', 'Solicitation Create Notification for Solicitation 2027.9001 City RFQ - Sample SIP Trunking from State of CT - DAS Procurement',
    'Sampletown, City of has issued Solicitation 2027.9001.\n'), 'CTSOURCE-2027.9001'],
  portseattle: [msg('syn-pos', 'vendorconnectnotifications@portseattle.org', 'New solicitation',
    'Procurement Number: 27-901 Solicitation Title: Sample Network Licenses Solicitation Description: Renewal of sample network software licenses Due Date 12/20/2026'), 'POS-27-901'],
  calep: [msg('syn-ca', 'donotreply@fiscal.ca.gov', 'Event Edited Notification',
    'Event Details Department/Agency: Department of Sample Services Event Id: 0000090001 Round/Version: Round 1 Version 2 Event Name: RFQ Sample Software Maintenance Event URL'), 'CALEP-0000090001'],
  bidspeed: [msg('syn-bs', 'Bidspeed <system@fedbidspeed.com>', 'Bidspeed My Active Federal Oportunities results',
    'Bidspeed found 2 opportunities matching your criteria.\nSubject: Sample Enterprise Software Licenses\nSolicitation Number: SMPL-27-0001\nAgency: DEPT OF SAMPLES\nOffice: SAMPLE PROCUREMENT\nLocation: Washington, DC\nNotice Type: Solicitation\nPosted Date: 11/30/2026\nResponse Date: 12/15/2026 3:00 PM\nSet Aside: NONE\nSubject: Sample Cloud Subscription Renewal\nSolicitation Number: SMPL-27-0002\nAgency: DEPT OF EXAMPLES\nOffice: EXAMPLE OFFICE\nLocation: Austin, TX\nNotice Type: Sources Sought\nPosted Date: 11/30/2026\nResponse Date: 12/18/2026\nSet Aside: Total Small Business\n'),
    'BIDSPEED-SMPL-27-0001'],
  mybidmatch: [msg('syn-mbm', 'noreply@mybidmatch.com', 'Your MyBidMatch results', 'Results:\n7A -- Sample software license renewal for example agency\n'), null],
};

// BidPrime alerts (provisional format; see docs/BIDPRIME.md)
export const BIDPRIME = {
  labelled: msg('syn-bp1', 'BidPrime Alerts <alerts@bidprime.com>', 'New leads from BidPrime: Software License Renewal, ...',
    'Hi Sample, here are your new leads for saved search "software licenses".\nTitle: Sample Software License Renewal\nAgency: Department of Sample Services\nState: TX\nSolicitation Number: ABC-27-001\nDue Date: 12/20/2026\nBid ID: 7000001\nhttps://app.bidprime.com/bids/7000001\nTitle: Example Cloud Phone Subscription\nAgency: City of Example\nState: CA\nDue Date: 01/10/2027\nBid ID: 7000002\n'),
  forwarded: msg('syn-bp2', 'Consult <consult@gjh-inc.com>', 'Fwd: New leads from BidPrime: Example Contact Center',
    '---------- Forwarded message ---------\nFrom: BidPrime Alerts <alerts@bidprime.com>\nTitle: Example Contact Center Licenses\nAgency: Example County\nDue Date: 02/01/2027\nBid ID: 7000003\n'),
  unknownFormat: msg('syn-bp3', 'alerts@bidprime.com', 'New leads from BidPrime', 'Log in to see your leads.'),
  sales: msg('syn-bp4', 'Rep Example <rep@bidprime.com>', 'BidPrime Overview', 'Thanks for your time today!'),
};

// ---- pipeline scenario (Zoom DR lifecycle, partner projects, reclassify, BidPrime/SAM alias merge) ----
const L = (o) => ({ Title: '', Agency: '', Source: '', Link: '', PostedDate: '2026-10-01', DueDate: '', EstimatedValue: '', NAICS_Keywords: '', SetAside_LicenseType: '', Status: 'New', FitScore: '', LastChecked: '2026-11-01', DriveLink: '', ClickUpTaskID: '', Notes: '', Track: 'license', ...o });
export const SEED_LICENSE = [
  L({ UniqueID: 'ZOOM-DR-900001', Title: 'Zoom Phone — City of Sample Bay', Agency: 'City of Sample Bay', Source: 'Portal:Zoom', Partner: 'zoom', PartnerRef: 'DR-900001' }),
  L({ UniqueID: 'ZOOM-DR-900002', Title: 'Zoom Rooms — Example State University', Agency: 'Example State University', Source: 'Portal:Zoom', Partner: 'zoom', PartnerRef: 'DR-900002' }),
  L({ UniqueID: 'ZOOM-DR-900003', Title: 'Zoom Contact Center — Town of Fictionville', Agency: 'Town of Fictionville', Source: 'Portal:Zoom', Partner: 'zoom', PartnerRef: 'DR-900003' }),
  L({ UniqueID: 'SAM-seed0001', Title: 'Sample software license renewal', Agency: 'Department of Sample Services', Source: 'SAM.gov', DueDate: '2026-12-20', NAICS_Keywords: '513210', Notes: 'Sol#:ABC-27-001' }),
  L({ UniqueID: 'V1-OPENAI-ACME', Title: 'Acme Widgets Pty Ltd deal registration', Agency: 'Acme Widgets Pty Ltd', Source: 'Partner:OpenAI', Notes: 'v1 row filed under Licenses' }),
];
const zoom = (id, subject, body, date) => msg(id, 'Zoom Partner Deal Registration Team <dealreg@zoom.us>', subject, body, { date });
export const SCENARIO = [
  zoom('syn-z1', 'RFP Pending: Zoom Phone (standalone) for City of Sample Bay || Deal Registration',
    'Dear Partner,\nThank you for submitting the deal Sample Bay RFP27-001 — VoIP Phone System\nBecause you indicated that this deal is an RFP, you are an RFP Participant.\nDeal Registration Number: DR-900001\nCustomer Name: City of Sample Bay\nDeal Amount: $12,000.00\nRFP Due Date: 01/04/2027\nExpiration Date: 03/01/2027\n', 'Thu, 29 Oct 2026 12:00:00 +0000'),
  zoom('syn-z2', 'Deal Reg Denial - DR-900002',
    'Deal Registration Number: DR-900002\nCustomer Name: Example State University\nThe reason for this denial is: another partner is registered on this account.\n', 'Mon, 02 Nov 2026 12:00:00 +0000'),
  zoom('syn-z3', 'RFP Pending: Zoom Contact Center for Town of Fictionville || Deal Registration',
    'Deal Registration Number: DR-900003\nCustomer Name: Town of Fictionville\nDeal Amount: $5,000.00\nRFP Due Date: 11/18/2026\nYou are an RFP Participant.\n', 'Tue, 03 Nov 2026 12:00:00 +0000'),
  zoom('syn-z4', 'Zoom Deal Registration Submitted - Sample Housing Authority',
    'Deal Registration Number: DR-900004\nCustomer Name: Sample Housing Authority\nDeal Amount: $8,500.00\nExpected Close Date: 12/18/2026\nExpiration Date: 02/15/2027\n', 'Wed, 25 Nov 2026 12:00:00 +0000'),
  msg('syn-o1', 'OpenAI Partner Support <partnersupport@openai.com>', 'Deal Registration: Acme Widgets Pty Ltd — ChatGPT Enterprise',
    'Thanks for submitting a deal registration for Acme Widgets Pty Ltd. Your registration is pending approval.\n', { date: 'Fri, 20 Nov 2026 12:00:00 +0000' }),
  msg('syn-a1', 'Anthropic Partners <partner-support@anthropic.com>', 'Services registration — Example Trading Pty Ltd',
    'We reviewed the services registration for Example Trading Pty Ltd (Project ABCDEFGHIJ12). Unfortunately we aren\'t able to accept this registration. If you have more detail, please resubmit.\n', { date: 'Sat, 21 Nov 2026 12:00:00 +0000' }),
  msg('syn-a2', 'GJH Ops <ops@gjh-inc.com>', 'Proposal: Claude sandbox for Example Health — GJH', 'Attached is our proposal and statement of work for a sandbox for Example Health, with a 4 week pilot.\n',
    { to: ['partner-support@anthropic.com'], date: 'Sun, 22 Nov 2026 12:00:00 +0000' }),
  msg('syn-o2', 'OpenAI Partner Network <openaipartnernetwork@openai.com>', 'Program change: seat minimum update for partners',
    'We are updating the seat minimum and tier requirement for partners. Incentives continue.\n', { date: 'Mon, 23 Nov 2026 12:00:00 +0000' }),
  BIDPRIME.labelled,
];
