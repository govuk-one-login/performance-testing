import {
  selectProfile,
  type ProfileList,
  describeProfile,
  createScenario,
  LoadProfile
} from '../common/utils/config/load-profiles'
import http, { type Response } from 'k6/http'

import { type Options } from 'k6/options'
import { timeGroup } from '../common/utils/request/timing'
import {
  isStatusCode200,
  isStatusCode302,
  pageContentCheck,
  redirectLocationValidation
} from '../common/utils/checks/assertions'
import { iterationsStarted, iterationsCompleted } from '../common/utils/custom_metric/counter'
import { getEnv } from '../common/utils/config/environment-variables'
import { getThresholds } from '../common/utils/config/thresholds'
import { uuidv4 } from '../common/utils/jslib'

const profiles: ProfileList = {
  smoke: {
    ...createScenario('sisIDproving', LoadProfile.smoke),
    ...createScenario('sisIDreuse', LoadProfile.smoke)
  }
}

const loadProfile = selectProfile(profiles)
const groupMap = {
  sisIDproving: [
    'B01_SISIDProve_01_LaunchOrchestratorStub',
    'B01_SISIDProve_02_ContinueOnOrchStub',
    'B01_SISIDProve_02_ContinueOnOrchStub::01_OrchStub',
    'B01_SISIDProve_02_ContinueOnOrchStub::02_Authorize_SISCall',
    'B01_SISIDProve_02_ContinueOnOrchStub::03_ConfirmDetails_SISCall',
    'B01_SISIDProve_02_ContinueOnOrchStub::04_OrchStub'
  ],

  sisIDreuse: [
    'B02_SISIDReuse_01_LaunchOrchestratorStub',
    'B02_SISIDReuse_02_ContinueOrchStub',
    'B02_SISIDReuse_02_ContinueOrchStub::01_OrchStub',
    'B02_SISIDReuse_02_ContinueOrchStub::02_Authorize_SISCall',
    'B02_SISIDReuse_02_ContinueOrchStub::03_ConfirmDetails_SISCall',
    'B02_SISIDReuse_03_ConfirmDetails',
    'B02_SISIDReuse_03_ConfirmDetails::01_ConfirmDetails_SISCall',
    'B02_SISIDReuse_03_ConfirmDetails::02_Callback_SISCall',
    'B02_SISIDReuse_03_ConfirmDetails::03_OrchStub'
  ]
} as const

export const options: Options = {
  scenarios: loadProfile.scenarios,
  thresholds: getThresholds(groupMap),
  tags: { name: '' }
}

export function setup(): void {
  describeProfile(loadProfile)
}

const environment = getEnv('ENVIRONMENT').toLocaleUpperCase()
const validEnvironments = ['BUILD', 'DEV']
if (!validEnvironments.includes(environment))
  throw new Error(`Environment '${environment}' not in [${validEnvironments.toString()}]`)

const env = {
  orchStubEndPoint: getEnv(`IDENTITY_SIS_${environment}_ORCH_STUB_URL`),
  auth_server_public_base_url: getEnv(`IDENTITY_SIS_${environment}_ENV_URL`),
  auth_server_private_base_url: getEnv(`IDENTITY_SIS_${environment}_ENV_PRIVATE_URL`),
  client_id: getEnv(`IDENTITY_SIS_${environment}_CLIENT_ID`)
}

function DataFormFields(createidentity: string | number): Record<string | number, string | number> {
  return {
    auth_server_public_base_url: env.auth_server_public_base_url,
    auth_server_private_base_url: env.auth_server_private_base_url,
    createidentity,
    sub: `urn:uuid: ${uuidv4()}`,
    govuk_signin_journey_id: uuidv4(),
    response_type: 'code',
    redirect_uri: env.orchStubEndPoint,
    client_id: env.client_id,
    iss: env.client_id,
    aud: env.auth_server_public_base_url,
    state: 'sample-state',
    vtr: 'P3',
    iat: Math.floor(Date.now() / 1000),
    nbf: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + 360
  }
}

export function sisIDproving(): void {
  const groups = groupMap.sisIDproving
  let res: Response

  iterationsStarted.add(1)

  // B01_SISIDProve_01_LaunchOrchestratorStub
  res = timeGroup(groups[0], () => http.get(env.orchStubEndPoint), {
    isStatusCode200,
    ...pageContentCheck('Orchestration stub')
  })

  // B01_SISIDProve_02_ContinueOnOrchStub
  timeGroup(groups[1], () => {
    // 01_OrchStub
    res = timeGroup(
      groups[2].split('::')[1],
      () =>
        res.submitForm({
          fields: DataFormFields('false') as Record<string, string>,
          submitSelector: '[type="submit"]',
          params: { redirects: 0 }
        }),
      {
        isStatusCode302,
        ...redirectLocationValidation(`${env.auth_server_public_base_url}/oauth2/authorize`)
      }
    )
    console.log(`Location Header: ${res.headers.Location}`)

    // 02_Authorize_SISCall
    res = timeGroup(groups[3].split('::')[1], () => http.get(res.headers.Location, { redirects: 0 }), {
      isStatusCode302,
      ...redirectLocationValidation(`${env.auth_server_public_base_url}/confirm-details`)
    })

    // 03_ConfirmDetails_SISCall
    res = timeGroup(groups[4].split('::')[1], () => http.get(res.headers.Location, { redirects: 0 }), {
      isStatusCode302,
      ...redirectLocationValidation(`${env.auth_server_public_base_url}/oauth2/callback`)
    })

    // 04_OrchStub
    res = timeGroup(groups[5].split('::')[1], () => http.get(res.headers.Location), {
      isStatusCode200,
      validateFinalUrl: r => r.url.includes('record_unavailable')
    })
  })

  iterationsCompleted.add(1)
}

export function sisIDreuse(): void {
  const groups = groupMap.sisIDreuse
  let res: Response

  iterationsStarted.add(1)

  // B02_SISIDReuse_01_LaunchOrchestratorStub
  res = timeGroup(groups[0], () => http.get(env.orchStubEndPoint), {
    isStatusCode200,
    ...pageContentCheck('Orchestration stub')
  })

  // B02_SISIDReuse_02_ContinueOrchStub
  timeGroup(groups[1], () => {
    // 01_OrchStub
    res = timeGroup(
      groups[2].split('::')[1],
      () =>
        res.submitForm({
          fields: DataFormFields('true') as Record<string, string>,
          submitSelector: '[type="submit"]',
          params: { redirects: 0 }
        }),
      {
        isStatusCode302,
        ...redirectLocationValidation(`${env.auth_server_public_base_url}/oauth2/authorize`)
      }
    )
    // 02_Authorize_SISCall
    res = timeGroup(groups[3].split('::')[1], () => http.get(res.headers.Location, { redirects: 0 }), {
      isStatusCode302,
      ...redirectLocationValidation(`${env.auth_server_public_base_url}/confirm-details`)
    })
    // 03_ConfirmDetails_SISCall
    res = timeGroup(groups[4].split('::')[1], () => http.get(res.headers.Location), {
      isStatusCode200,
      ...pageContentCheck('Confirm your details')
    })
    return res
  })

  // B02_SISIDReuse_03_ConfirmDetails

  timeGroup(groups[5], () => {
    // 01_ConfirmDetails_SISCall
    res = timeGroup(
      groups[6].split('::')[1],
      () =>
        res.submitForm({
          fields: { action: 'Continue' },
          params: { redirects: 0 }
        }),
      {
        isStatusCode302,
        ...redirectLocationValidation(`${env.auth_server_public_base_url}/oauth2/callback`)
      }
    )

    // 02_Callback_SISCall
    res = timeGroup(groups[7].split('::')[1], () => http.get(res.headers.Location, { redirects: 0 }), {
      isStatusCode302,
      ...redirectLocationValidation(`${env.orchStubEndPoint}/?code=`),
      ...redirectLocationValidation('&state=sample-state')
    })

    // 03_OrchStub
    res = timeGroup(groups[8].split('::')[1], () => http.get(res.headers.Location), {
      isStatusCode200,
      ...pageContentCheck('Retrieved user identity')
    })
  })

  iterationsCompleted.add(1)
}
