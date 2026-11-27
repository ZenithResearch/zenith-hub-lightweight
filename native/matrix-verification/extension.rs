// Hub policy/API extension to matrix-rust-sdk-crypto-nodejs v0.7.0.
// Upstream cryptographic operations remain in matrix-sdk-crypto. Apache-2.0.
use matrix_sdk_common::ruma::events::key::verification::{cancel::CancelCode, VerificationMethod};
use matrix_sdk_crypto::types::requests::OutgoingVerificationRequest as HubVerificationRequest;
use serde_json::{json as hub_json, Value as HubValue};

fn hub_error() -> napi::Error {
    napi::Error::from_reason("matrix_chat_device_changed")
}
fn hub_request(r: HubVerificationRequest) -> napi::Result<HubValue> {
    match r {
        HubVerificationRequest::ToDevice(r) => {
            Ok(hub_json!({"id":r.txn_id,"eventType":r.event_type,"body":{"messages":r.messages}}))
        }
        _ => Err(napi::Error::from_reason(
            "matrix_chat_verification_method_unsupported",
        )),
    }
}
fn hub_device(d: &matrix_sdk_crypto::Device) -> HubValue {
    hub_json!({"userId":d.user_id(),"deviceId":d.device_id(),"name":d.display_name(),
      "ed25519":d.ed25519_key().map(|k|k.to_base64()),"curve25519":d.curve25519_key().map(|k|k.to_base64()),
      "verified":d.is_verified(),"crossSigned":d.is_cross_signing_trusted(),"deleted":d.is_deleted()})
}
#[napi]
impl OlmMachine {
    /// Public own-device state only; no private key export.
    #[napi]
    pub async fn hub_devices(&self) -> napi::Result<String> {
        let devices = self
            .inner
            .get_user_devices(self.inner.user_id(), None)
            .await
            .map_err(into_err)?;
        let rows: Vec<_> = devices.devices().map(|d| hub_device(&d)).collect();
        serde_json::to_string(&rows).map_err(into_err)
    }
    /// SAS is always targeted at an exact own device, including before acceptance.
    #[napi]
    pub async fn hub_verification_action(
        &self,
        device_id: String,
        ed25519: String,
        curve25519: String,
        flow_id: String,
        action: String,
    ) -> napi::Result<String> {
        let id: matrix_sdk_common::ruma::OwnedDeviceId = device_id.into();
        let device = self
            .inner
            .get_device(self.inner.user_id(), &id, None)
            .await
            .map_err(into_err)?
            .ok_or_else(hub_error)?;
        if device.is_deleted()
            || device.device_id() == self.inner.device_id()
            || device.ed25519_key().map(|k| k.to_base64()) != Some(ed25519)
            || device.curve25519_key().map(|k| k.to_base64()) != Some(curve25519)
        {
            return Err(hub_error());
        }
        let mut outgoing = Vec::new();
        let mut signature = None;
        let mut flow = flow_id;
        if action == "request" {
            let (r, o) = device.request_verification_with_methods(vec![VerificationMethod::SasV1]);
            flow = r.flow_id().as_str().into();
            outgoing.push(hub_request(o)?);
        } else {
            let request = self
                .inner
                .get_verification_request(self.inner.user_id(), &flow)
                .ok_or_else(hub_error)?;
            let sas = self
                .inner
                .get_verification(self.inner.user_id(), &flow)
                .and_then(|v| v.sas_v1());
            if let Some(ref s) = sas {
                if s.other_device().ed25519_key() != device.ed25519_key()
                    || s.other_device().curve25519_key() != device.curve25519_key()
                {
                    return Err(hub_error());
                }
            }
            let bound = sas
                .as_ref()
                .map(|s| s.other_device_id().to_owned())
                .or_else(|| request.other_device_id());
            if bound.as_deref() != Some(id.as_ref()) || request.timed_out() {
                return Err(hub_error());
            }
            match action.as_str() {
                "accept" => {
                    if let Some(o) = request.accept_with_methods(vec![VerificationMethod::SasV1]) {
                        outgoing.push(hub_request(o)?);
                    }
                }
                "start" => {
                    if let Some((_, o)) = request.start_sas().await.map_err(into_err)? {
                        outgoing.push(hub_request(o)?);
                    }
                }
                "match" => {
                    let s = sas.ok_or_else(hub_error)?;
                    if !s.can_be_presented() {
                        return Err(hub_error());
                    }
                    let (rows, sig) = s.confirm().await.map_err(into_err)?;
                    for r in rows {
                        outgoing.push(hub_request(r)?);
                    }
                    signature = sig.map(|r| hub_json!({"signed_keys":r.signed_keys}));
                }
                "cancel" | "mismatch" => {
                    let o = if let Some(s) = sas {
                        s.cancel_with_code(if action == "mismatch" {
                            CancelCode::MismatchedSas
                        } else {
                            CancelCode::User
                        })
                    } else {
                        request.cancel()
                    };
                    if let Some(o) = o {
                        outgoing.push(hub_request(o)?);
                    }
                }
                _ => return Err(hub_error()),
            }
        }
        Ok(hub_json!({"flowId":flow,"outgoing":outgoing,"signature":signature}).to_string())
    }
    /// Progress protocol acceptance only after the user accepted the request.
    #[napi]
    pub async fn hub_verifications(&self, approved_flows: Vec<String>) -> napi::Result<String> {
        let mut rows = Vec::new();
        let mut outgoing = Vec::new();
        for r in self
            .inner
            .get_verification_requests(self.inner.user_id())
            .into_iter()
            .take(32)
        {
            let mut sas = self
                .inner
                .get_verification(self.inner.user_id(), r.flow_id().as_str())
                .and_then(|v| v.sas_v1());
            if sas.is_none()
                && r.we_started()
                && r.is_ready()
                && !r.timed_out()
                && approved_flows.iter().any(|f| f == r.flow_id().as_str())
            {
                if let Some((s, o)) = r.start_sas().await.map_err(into_err)? {
                    sas = Some(Box::new(s));
                    outgoing.push(hub_request(o)?);
                }
            }
            let device_id = sas
                .as_ref()
                .map(|s| s.other_device_id().to_owned())
                .or_else(|| r.other_device_id());
            let Some(id) = device_id else {
                rows.push(hub_json!({"flowId":r.flow_id().as_str(),"device":null,"state":if r.timed_out(){"expired"}else if r.is_cancelled(){"cancelled"}else{"done"},"weStarted":r.we_started(),"emoji":null,"decimals":null}));
                continue;
            };
            let Some(device) = self
                .inner
                .get_device(self.inner.user_id(), &id, None)
                .await
                .map_err(into_err)?
            else {
                continue;
            };
            let mut state = if r.timed_out() {
                "expired"
            } else if r.is_cancelled() {
                "cancelled"
            } else if r.is_done() {
                "done"
            } else if r.is_ready() {
                "accepted"
            } else {
                "requested"
            };
            let mut emoji = None;
            let mut decimals = None;
            if let Some(s) = sas {
                if !r.timed_out()
                    && !s.timed_out()
                    && s.other_device().ed25519_key() == device.ed25519_key()
                    && s.other_device().curve25519_key() == device.curve25519_key()
                    && approved_flows.iter().any(|f| f == r.flow_id().as_str())
                {
                    if let Some(o) = s.accept() {
                        outgoing.push(hub_request(o)?);
                    }
                }
                state = if s.other_device().ed25519_key() != device.ed25519_key()
                    || s.other_device().curve25519_key() != device.curve25519_key()
                {
                    "device-changed"
                } else if s.timed_out() {
                    "expired"
                } else if s.is_cancelled() {
                    "cancelled"
                } else if s.is_done() {
                    "done"
                } else if s.have_we_confirmed() {
                    "awaiting-peer"
                } else if s.can_be_presented() {
                    "comparing"
                } else {
                    "accepted"
                };
                if state == "comparing" {
                    emoji = s.emoji().map(|es| {
                        es.into_iter()
                            .map(|e| hub_json!({"symbol":e.symbol,"description":e.description}))
                            .collect::<Vec<_>>()
                    });
                    decimals = s.decimals().map(|(a, b, c)| vec![a, b, c]);
                }
            }
            rows.push(hub_json!({"flowId":r.flow_id().as_str(),"device":hub_device(&device),"state":state,"weStarted":r.we_started(),"emoji":emoji,"decimals":decimals}));
        }
        Ok(hub_json!({"flows":rows,"outgoing":outgoing}).to_string())
    }
    /// Explicit targeted request. Automatic room-key gossip stays disabled.
    #[napi]
    pub async fn hub_request_room_key(
        &self,
        device_id: String,
        ed25519: String,
        curve25519: String,
        room_id: String,
        session_id: String,
        sender_key: String,
    ) -> napi::Result<String> {
        use matrix_sdk_crypto::types::events::room_key_request::{
            RoomKeyRequestContent, SupportedKeyInfo,
        };
        let id: matrix_sdk_common::ruma::OwnedDeviceId = device_id.into();
        let d = self
            .inner
            .get_device(self.inner.user_id(), &id, None)
            .await
            .map_err(into_err)?
            .ok_or_else(hub_error)?;
        if d.is_deleted()
            || !d.is_verified()
            || d.ed25519_key().map(|k| k.to_base64()) != Some(ed25519)
            || d.curve25519_key().map(|k| k.to_base64()) != Some(curve25519)
        {
            return Err(hub_error());
        }
        let info:SupportedKeyInfo=serde_json::from_value(hub_json!({"algorithm":"m.megolm.v1.aes-sha2","room_id":room_id,"session_id":session_id,"sender_key":sender_key})).map_err(into_err)?;
        let request = matrix_sdk_crypto::GossipRequest {
            request_recipient: self.inner.user_id().to_owned(),
            request_id: matrix_sdk_common::ruma::TransactionId::new(),
            info: info.clone().into(),
            sent_out: true,
        };
        let content = RoomKeyRequestContent::new_request(
            info.into(),
            self.inner.device_id().to_owned(),
            request.request_id.clone(),
        );
        let mut outgoing = matrix_sdk_crypto::types::requests::ToDeviceRequest::new(
            self.inner.user_id(),
            id,
            "m.room_key_request",
            Raw::new(&content).map_err(into_err)?.cast(),
        );
        outgoing.txn_id = request.request_id.clone();
        let store = std::ops::Deref::deref(self.inner.store());
        store
            .save_changes(matrix_sdk_crypto::store::types::Changes {
                key_requests: vec![request],
                ..Default::default()
            })
            .await
            .map_err(into_err)?;
        Ok(hub_request(outgoing.into())?.to_string())
    }
    /// Export exactly one requested session directly into an encrypted own-device envelope.
    /// No raw room key crosses the native boundary. Caller journals envelope before HTTP.
    #[napi]
    pub async fn hub_forward_room_key(
        &self,
        device_id: String,
        ed25519: String,
        curve25519: String,
        room_id: String,
        session_id: String,
        sender_key: String,
    ) -> napi::Result<String> {
        let id: matrix_sdk_common::ruma::OwnedDeviceId = device_id.into();
        let room: matrix_sdk_common::ruma::OwnedRoomId = room_id.try_into().map_err(into_err)?;
        let d = self
            .inner
            .get_device(self.inner.user_id(), &id, None)
            .await
            .map_err(into_err)?
            .ok_or_else(hub_error)?;
        if d.is_deleted()
            || !d.is_verified()
            || d.device_id() == self.inner.device_id()
            || d.ed25519_key().map(|k| k.to_base64()) != Some(ed25519)
            || d.curve25519_key().map(|k| k.to_base64()) != Some(curve25519)
        {
            return Err(hub_error());
        }
        let session = self
            .inner
            .store()
            .get_inbound_group_session(&room, &session_id)
            .await
            .map_err(into_err)?
            .ok_or_else(|| napi::Error::from_reason("matrix_chat_room_key_unavailable"))?;
        if session.sender_key().to_base64() != sender_key {
            return Err(hub_error());
        }
        let (olm, content) = d
            .encrypt_room_key_for_forwarding(session, None)
            .await
            .map_err(into_err)?;
        let store = std::ops::Deref::deref(self.inner.store());
        store
            .save_changes(matrix_sdk_crypto::store::types::Changes {
                sessions: vec![olm],
                ..Default::default()
            })
            .await
            .map_err(into_err)?;
        let request = matrix_sdk_crypto::types::requests::ToDeviceRequest::new(
            self.inner.user_id(),
            id,
            "m.room.encrypted",
            content.cast(),
        );
        Ok(hub_request(request.into())?.to_string())
    }
}
